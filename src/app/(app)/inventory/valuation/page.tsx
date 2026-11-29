import type { Metadata } from 'next';
import Link from 'next/link';

import { PrintButton } from '@/components/data/print-button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { startOfZonedMonth, zonedToday, instantToZoned } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { formatQuantity } from '@/modules/inventory/format';
import { stockValuation } from '@/modules/inventory/valuation';
import { requirePermission, requireTenantContext } from '@/server/context';
import { z } from 'zod';

export const metadata: Metadata = { title: 'Stock valuation and movement' };

const paramsSchema = z.object({
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
});

export default async function StockValuationPage({
  searchParams,
}: PageProps<'/inventory/valuation'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'inventory.view');
  const params = paramsSchema.parse(await searchParams);
  const to = params.to ?? zonedToday(ctx.tenant.timezone);
  const from =
    params.from ?? instantToZoned(ctx.tenant.timezone, startOfZonedMonth(ctx.tenant.timezone)).date;
  const report = await stockValuation(ctx, from, to);
  const money = (value: string | null) =>
    value === null ? '—' : formatMoney(value, ctx.tenant.currency);

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/inventory" className="underline-offset-4 hover:underline">
          Inventory
        </Link>{' '}
        / Stock valuation
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Stock valuation and movement</h1>
          <p className="text-sm text-muted-foreground">
            {ctx.tenant.legalName ?? ctx.tenant.name} · {formatCalendarDate(from)} to{' '}
            {formatCalendarDate(to)}
          </p>
        </div>
        <PrintButton />
      </div>
      <form
        method="get"
        className="no-print flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1 text-sm">
          From
          <Input type="date" name="from" defaultValue={from} className="w-auto" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          To
          <Input type="date" name="to" defaultValue={to} className="w-auto" />
        </label>
        <Button type="submit" size="sm">
          Show
        </Button>
      </form>

      <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Stock on hand at cost</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(report.closingValue)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Cost of stock used</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(report.usedValue)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Shrinkage at cost</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(report.shrinkageValue)}</dd>
        </div>
      </dl>
      {report.uncosted > 0 && (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {report.uncosted} item{report.uncosted === 1 ? ' holds' : 's hold'} stock with no unit
          cost recorded, so {report.uncosted === 1 ? 'it is' : 'they are'} left out of the values.
        </p>
      )}

      <Card>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-normal">Item</th>
                <th className="py-2 pl-2 text-right font-normal">Opening</th>
                <th className="py-2 pl-2 text-right font-normal">Received</th>
                <th className="py-2 pl-2 text-right font-normal">Used</th>
                <th className="py-2 pl-2 text-right font-normal">Wasted</th>
                <th className="py-2 pl-2 text-right font-normal">Corrections and counts</th>
                <th className="py-2 pl-2 text-right font-normal">Closing</th>
                <th className="py-2 pl-2 text-right font-normal">Unit cost</th>
                <th className="py-2 pl-2 text-right font-normal">Value</th>
                <th className="py-2 pl-2 text-right font-normal">Shrinkage</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-6 text-center text-muted-foreground">
                    No stock movements up to {formatCalendarDate(to)}.
                  </td>
                </tr>
              )}
              {report.rows.map((row) => (
                <tr key={row.id} className="border-b border-dashed">
                  <td className="py-1.5 pr-3">
                    <Link
                      href={`/inventory/${row.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {row.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {[row.category, row.sku, row.unit].filter(Boolean).join(' · ')}
                    </span>
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatQuantity(row.opening)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatQuantity(row.received)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatQuantity(row.used)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatQuantity(row.wasted)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatQuantity(row.adjustments)}
                  </td>
                  <td className="py-1.5 pl-2 text-right font-medium tabular-nums">
                    {formatQuantity(row.closing)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(row.unitCost)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(row.closingValue)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatQuantity(row.shrinkage)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Closing = opening + received − used − wasted ± corrections and stocktakes. Values use each
        item&apos;s current recorded unit cost (the last cost received or entered); the cost of
        stock used and shrinkage are worked out the same way. Stock is not yet posted to the books,
        so the cost of goods sold in the Profit and Loss remains the accounting figure. At year end
        a business may value trading stock at cost, market selling value or replacement value;
        choose with your accountant.
      </p>
    </div>
  );
}
