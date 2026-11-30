import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { ReportExport } from '@/modules/books/components/books-tools';
import { DateRangeForm, ReportHeader, ReportNote } from '@/modules/books/components/report-parts';
import { formatAmount } from '@/modules/books/labels';
import { financialYearStart } from '@/modules/books/money';
import { getBooksSettings } from '@/modules/books/queries';
import { payrollSummary } from '@/modules/books/report-queries';
import { reportParamsSchema } from '@/modules/books/schemas';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Payroll Summary' };

export default async function PayrollSummaryPage({
  searchParams,
}: PageProps<'/books/reports/payroll'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view_payroll');
  const settings = await getBooksSettings(ctx);
  if (!settings) redirect('/books');
  const params = reportParamsSchema.parse(await searchParams);
  const to = params.to ?? zonedToday(ctx.tenant.timezone);
  const from = params.from ?? financialYearStart(to, settings.financialYearStartMonth);
  const summary = await payrollSummary(ctx, from, to);
  const currency = ctx.tenant.currency;
  const money = (value: string) => formatAmount(value, currency);

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      <ReportHeader
        title="Payroll Summary"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name} · paid ${formatCalendarDate(from)} to ${formatCalendarDate(to)}`}
        actions={
          hasPermission(ctx, 'books.export') && (
            <ReportExport
              report={{ report: 'payroll-summary', from, to }}
              fileName={`payroll-summary-${from}-${to}.csv`}
              rows={summary.rows.map((row) => ({
                Employee: row.employee,
                Payslips: row.payslips,
                Gross: row.gross,
                'PAYG withheld': row.withheld,
                Super: row.superAmount,
                'Net pay': row.net,
              }))}
            />
          )
        }
      />
      <DateRangeForm from={from} to={to} />
      <Card>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-normal">Employee</th>
                <th className="py-2 pl-2 text-right font-normal">Payslips</th>
                <th className="py-2 pl-2 text-right font-normal">Gross</th>
                <th className="py-2 pl-2 text-right font-normal">PAYG withheld</th>
                <th className="py-2 pl-2 text-right font-normal">Super</th>
                <th className="py-2 pl-2 text-right font-normal">Net pay</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">
                    No payslips paid in this period.
                  </td>
                </tr>
              )}
              {summary.rows.map((row) => (
                <tr key={row.employee} className="border-b border-dashed">
                  <td className="py-1.5 pr-3" data-sensitive>
                    {row.employee}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{row.payslips}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(row.gross)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(row.withheld)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(row.superAmount)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(row.net)}</td>
                </tr>
              ))}
              <tr className="border-b-4 border-double font-semibold">
                <td className="py-2 pr-3">Total</td>
                <td className="py-2 pl-2 text-right tabular-nums">{summary.totals.payslips}</td>
                <td className="py-2 pl-2 text-right tabular-nums">{money(summary.totals.gross)}</td>
                <td className="py-2 pl-2 text-right tabular-nums">
                  {money(summary.totals.withheld)}
                </td>
                <td className="py-2 pl-2 text-right tabular-nums">
                  {money(summary.totals.superAmount)}
                </td>
                <td className="py-2 pl-2 text-right tabular-nums">{money(summary.totals.net)}</td>
              </tr>
            </tbody>
          </table>
        </CardContent>
      </Card>
      <ReportNote>
        From payslips released in Meroidea, by payment date, as they are posted to the books. Wages
        paid outside Meroidea payroll are not included. Leave balances and leave liability are under
        Payroll, Leave; year-to-date amounts by STP category are under Payroll, Single Touch
        Payroll.
      </ReportNote>
    </div>
  );
}
