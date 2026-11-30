import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { ReportExport } from '@/modules/books/components/books-tools';
import {
  DateRangeForm,
  PayrollNote,
  ReportHeader,
  ReportNote,
  TotalRow,
} from '@/modules/books/components/report-parts';
import { formatAmount } from '@/modules/books/labels';
import { financialYearStart } from '@/modules/books/money';
import { excludesPayroll, getBooksSettings } from '@/modules/books/queries';
import { cashFlow } from '@/modules/books/report-queries';
import { reportParamsSchema } from '@/modules/books/schemas';
import type { Activity } from '@/modules/books/statements';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Statement of Cash Flows' };

const ACTIVITIES: { key: Activity; title: string; total: string }[] = [
  {
    key: 'operating',
    title: 'Cash flows from operating activities',
    total: 'Net cash from operating activities',
  },
  {
    key: 'investing',
    title: 'Cash flows from investing activities',
    total: 'Net cash from investing activities',
  },
  {
    key: 'financing',
    title: 'Cash flows from financing activities',
    total: 'Net cash from financing activities',
  },
];

export default async function CashFlowPage({
  searchParams,
}: PageProps<'/books/reports/cash-flow'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  const settings = await getBooksSettings(ctx);
  if (!settings) redirect('/books');
  const params = reportParamsSchema.parse(await searchParams);
  const to = params.to ?? zonedToday(ctx.tenant.timezone);
  const from = params.from ?? financialYearStart(to, settings.financialYearStartMonth);
  const statement = await cashFlow(ctx, from, to);
  const currency = ctx.tenant.currency;
  const money = (value: string) => formatAmount(value, currency);

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      <ReportHeader
        title="Statement of Cash Flows"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name} · ${formatCalendarDate(from)} to ${formatCalendarDate(to)}`}
        actions={
          hasPermission(ctx, 'books.export') && (
            <ReportExport
              report={{ report: 'cash-flow', from, to }}
              fileName={`cash-flow-${from}-${to}.csv`}
              rows={[
                ...statement.lines
                  .filter((line) => line.amount !== '0.00')
                  .map((line) => ({
                    Activity: line.activity,
                    Line: line.label,
                    Amount: line.amount,
                  })),
                {
                  Activity: '',
                  Line: 'Net increase (decrease) in cash',
                  Amount: statement.netChange,
                },
                {
                  Activity: '',
                  Line: 'Cash at the beginning of the period',
                  Amount: statement.openingCash,
                },
                {
                  Activity: '',
                  Line: 'Cash at the end of the period',
                  Amount: statement.closingCash,
                },
              ]}
            />
          )
        }
      />
      <DateRangeForm from={from} to={to} />
      <PayrollNote show={excludesPayroll(ctx)} />
      {!statement.balanced && (
        <p
          role="alert"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive-text"
        >
          Opening cash plus the movements does not equal closing cash. Please tell support: this
          should never happen.
        </p>
      )}
      <Card>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            {ACTIVITIES.map((activity) => {
              const lines = statement.lines.filter(
                (line) => line.activity === activity.key && line.amount !== '0.00',
              );
              return (
                <tbody key={activity.key}>
                  <tr>
                    <th colSpan={2} className="pt-4 pb-1 text-left font-semibold">
                      {activity.title}
                    </th>
                  </tr>
                  {lines.length === 0 && (
                    <tr className="border-b border-dashed">
                      <td className="py-1.5 text-muted-foreground" colSpan={2}>
                        None in this period
                      </td>
                    </tr>
                  )}
                  {lines.map((line) => (
                    <tr key={line.line} className="border-b border-dashed">
                      <td className="py-1.5 pr-3">{line.label}</td>
                      <td className="py-1.5 text-right tabular-nums">{money(line.amount)}</td>
                    </tr>
                  ))}
                  <TotalRow
                    label={activity.total}
                    amount={statement[activity.key]}
                    currency={currency}
                  />
                </tbody>
              );
            })}
            <tbody>
              <TotalRow
                label="Net increase (decrease) in cash held"
                amount={statement.netChange}
                currency={currency}
              />
              <TotalRow
                label="Cash at the beginning of the period"
                amount={statement.openingCash}
                currency={currency}
              />
              <TotalRow
                label="Cash at the end of the period"
                amount={statement.closingCash}
                currency={currency}
                strong
              />
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="overflow-x-auto">
          <h2 className="mb-1 font-medium">
            Reconciliation of net cash from operating activities to profit
          </h2>
          <table className="w-full min-w-[28rem] text-sm">
            <tbody>
              <tr className="border-b border-dashed">
                <td className="py-1.5 pr-3">Net profit for the period</td>
                <td className="py-1.5 text-right tabular-nums">
                  {money(statement.reconciliation.netProfit)}
                </td>
              </tr>
              {statement.reconciliation.nonCashItems !== '0.00' && (
                <tr className="border-b border-dashed">
                  <td className="py-1.5 pr-3">Depreciation and other non-cash items</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {money(statement.reconciliation.nonCashItems)}
                  </td>
                </tr>
              )}
              <tr>
                <th colSpan={2} className="pt-3 pb-1 text-left font-medium">
                  Changes in operating assets and liabilities
                </th>
              </tr>
              {statement.reconciliation.workingCapital.map((row) => (
                <tr key={row.accountId} className="border-b border-dashed">
                  <td className="py-1.5 pr-3">
                    {/* As published accounts word it: assets (increase) decrease, liabilities increase (decrease). */}
                    {row.type === 'asset' ? '(Increase) decrease' : 'Increase (decrease)'} in{' '}
                    <span className="text-muted-foreground tabular-nums">{row.code}</span>{' '}
                    {row.name}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{money(row.amount)}</td>
                </tr>
              ))}
              <TotalRow
                label="Net cash from operating activities"
                amount={statement.reconciliation.operating}
                currency={currency}
                strong
              />
            </tbody>
          </table>
        </CardContent>
      </Card>
      <ReportNote>
        Direct method. Cash is every bank, cash and credit card account in the chart (a card owed
        shows as negative cash). Receipts and payments include GST; GST on assets bought or sold is
        an operating cash flow (AASB Interpretation 1031). Opening balance entries set the opening
        cash and are not shown as movements. An asset bought on a bill appears when the bill is
        paid, under payments to suppliers. Review classification with your accountant before using
        this in general purpose financial statements.
      </ReportNote>
    </div>
  );
}
