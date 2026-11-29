import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { GST_BASIS_LABELS, periodContaining } from '@/modules/books/bas';
import { getBasSettings } from '@/modules/books/bas-queries';
import { ReportExport } from '@/modules/books/components/books-tools';
import { DateRangeForm, ReportHeader, ReportNote } from '@/modules/books/components/report-parts';
import { formatAmount } from '@/modules/books/labels';
import { getBooksSettings } from '@/modules/books/queries';
import { gstDetail } from '@/modules/books/report-queries';
import { reportParamsSchema } from '@/modules/books/schemas';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'GST Detail' };

const SIDE_TITLE = {
  sales: 'GST on sales (1A)',
  purchases: 'GST on purchases (1B)',
  none: 'Not on the statement',
} as const;

export default async function GstDetailPage({ searchParams }: PageProps<'/books/reports/gst'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  const settings = await getBooksSettings(ctx);
  if (!settings) redirect('/books');
  const bas = await getBasSettings(ctx);
  const params = reportParamsSchema.parse(await searchParams);
  const today = zonedToday(ctx.tenant.timezone);
  const current = periodContaining(today, bas.gstFrequency, settings.financialYearStartMonth);
  const to = params.to ?? current.end;
  const from = params.from ?? current.start;
  const basis = params.basis ?? bas.gstBasis;
  const detail = await gstDetail(ctx, from, to, basis);
  const currency = ctx.tenant.currency;
  const money = (value: string) => formatAmount(value, currency);

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <ReportHeader
        title="GST Detail"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name} · ${formatCalendarDate(from)} to ${formatCalendarDate(to)} · ${GST_BASIS_LABELS[basis]}`}
        actions={
          hasPermission(ctx, 'books.export') && (
            <ReportExport
              report={{ report: 'gst-detail', from, to }}
              fileName={`gst-detail-${from}-${to}.csv`}
              rows={detail.groups.flatMap((group) =>
                group.rows.map((row) => ({
                  'Tax code': group.taxCode,
                  Side: group.side,
                  Date: row.date,
                  Entry: row.entryNumber,
                  Description: row.description,
                  Account: row.account,
                  Labels: row.labels.join(' '),
                  'Including GST': row.gross,
                  'Excluding GST': row.net,
                  GST: row.gst,
                })),
              )}
            />
          )
        }
      />
      <DateRangeForm from={from} to={to}>
        <label className="flex flex-col gap-1 text-sm">
          Basis
          <select
            name="basis"
            defaultValue={basis}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="accrual">Accrual</option>
            <option value="cash">Cash</option>
          </select>
        </label>
      </DateRangeForm>

      <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">GST on sales</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(detail.gstOnSales)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">GST on purchases</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(detail.gstOnPurchases)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Net GST</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(detail.net)}</dd>
        </div>
        {detail.gstAccountMovement !== null && (
          <div>
            <dt className="text-muted-foreground">GST account moved</dt>
            <dd
              className={
                detail.gstAccountMovement === detail.net
                  ? 'text-lg font-semibold tabular-nums'
                  : 'text-lg font-semibold text-destructive-text tabular-nums'
              }
            >
              {money(detail.gstAccountMovement)}
            </dd>
          </div>
        )}
      </dl>

      {(['sales', 'purchases', 'none'] as const).map((side) => {
        const groups = detail.groups.filter((group) => group.side === side);
        if (groups.length === 0) return null;
        return (
          <section key={side} className="flex flex-col gap-3" aria-label={SIDE_TITLE[side]}>
            <h2 className="font-medium">{SIDE_TITLE[side]}</h2>
            {groups.map((group) => (
              <Card key={group.taxCode}>
                <CardContent className="overflow-x-auto">
                  <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-medium">{group.taxCode}</h3>
                    <span className="text-sm tabular-nums">
                      {money(group.gross)} · excluding GST {money(group.net)} · GST{' '}
                      {money(group.gst)}
                    </span>
                  </div>
                  <table className="w-full min-w-[40rem] text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="border-b">
                        <th className="py-1 pr-2 text-left font-normal">Date</th>
                        <th className="py-1 pr-2 text-left font-normal">Entry</th>
                        <th className="py-1 pr-2 text-left font-normal">Account</th>
                        <th className="py-1 pr-2 text-left font-normal">Labels</th>
                        <th className="py-1 pl-2 text-right font-normal">Including GST</th>
                        <th className="py-1 pl-2 text-right font-normal">GST</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row, index) => (
                        <tr key={`${row.entryId}-${index}`} className="border-b border-dashed">
                          <td className="py-1 pr-2 whitespace-nowrap">
                            {formatCalendarDate(row.date)}
                          </td>
                          <td className="py-1 pr-2">
                            <Link
                              href={`/books/entries/${row.entryId}`}
                              className="underline-offset-4 hover:underline"
                            >
                              #{row.entryNumber} {row.description}
                            </Link>
                          </td>
                          <td className="py-1 pr-2 whitespace-nowrap">{row.account}</td>
                          <td className="py-1 pr-2 text-xs">{row.labels.join(', ')}</td>
                          <td className="py-1 pl-2 text-right tabular-nums">{money(row.gross)}</td>
                          <td className="py-1 pl-2 text-right tabular-nums">{money(row.gst)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            ))}
          </section>
        );
      })}
      <ReportNote>
        Worked out exactly as the BAS is, line by line, before cents are left off: the GST recorded
        on each line (accounts method), G labels including GST. On the cash basis an invoice or bill
        counts as it is paid, in proportion. Late entries carried to a statement are shown on the
        BAS itself, not here.
      </ReportNote>
    </div>
  );
}
