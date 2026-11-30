import type { Metadata } from 'next';
import Link from 'next/link';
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
} from '@/modules/books/components/report-parts';
import { formatAmount } from '@/modules/books/labels';
import { financialYearStart } from '@/modules/books/money';
import { excludesPayroll, getBooksSettings } from '@/modules/books/queries';
import { generalLedger } from '@/modules/books/report-queries';
import { reportParamsSchema } from '@/modules/books/schemas';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'General Ledger' };

export default async function GeneralLedgerPage({
  searchParams,
}: PageProps<'/books/reports/general-ledger'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  const settings = await getBooksSettings(ctx);
  if (!settings) redirect('/books');
  const params = reportParamsSchema.parse(await searchParams);
  const to = params.to ?? zonedToday(ctx.tenant.timezone);
  const from = params.from ?? financialYearStart(to, settings.financialYearStartMonth);
  const yearStart = financialYearStart(from, settings.financialYearStartMonth);
  const ledger = await generalLedger(ctx, from, to, yearStart);
  const currency = ctx.tenant.currency;
  const money = (value: string) => (value === '0.00' ? '' : formatAmount(value, currency));

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <ReportHeader
        title="General Ledger"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name} · ${formatCalendarDate(from)} to ${formatCalendarDate(to)}`}
        actions={
          hasPermission(ctx, 'books.export') && (
            <ReportExport
              report={{ report: 'general-ledger', from, to }}
              fileName={`general-ledger-${from}-${to}.csv`}
              rows={ledger.accounts.flatMap((account) => [
                {
                  Account: `${account.code} ${account.name}`,
                  Date: from,
                  Entry: '',
                  Description: 'Opening balance',
                  Reference: '',
                  Debit: '',
                  Credit: '',
                  Balance: account.opening,
                },
                ...account.rows.map((row) => ({
                  Account: `${account.code} ${account.name}`,
                  Date: row.date,
                  Entry: row.number,
                  Description: row.lineDescription
                    ? `${row.description}: ${row.lineDescription}`
                    : row.description,
                  Reference: row.reference ?? '',
                  Debit: row.debit === '0.00' ? '' : row.debit,
                  Credit: row.credit === '0.00' ? '' : row.credit,
                  Balance: row.balance,
                })),
              ])}
            />
          )
        }
      />
      <DateRangeForm from={from} to={to} />
      <PayrollNote show={excludesPayroll(ctx)} />
      {ledger.truncated && (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          This period has more than 20,000 lines; only the first are shown. Choose a shorter period.
        </p>
      )}
      {ledger.accounts.map((account) => (
        <Card key={account.accountId}>
          <CardContent className="overflow-x-auto">
            <h2 className="mb-1 font-medium">
              <Link
                href={`/books/accounts/${account.accountId}?from=${from}&to=${to}`}
                className="underline-offset-4 hover:underline"
              >
                <span className="text-muted-foreground tabular-nums">{account.code}</span>{' '}
                {account.name}
              </Link>
            </h2>
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-1 pr-2 text-left font-normal">Date</th>
                  <th className="py-1 pr-2 text-left font-normal">Entry</th>
                  <th className="py-1 pr-2 text-left font-normal">Description</th>
                  <th className="py-1 pl-2 text-right font-normal">Debit</th>
                  <th className="py-1 pl-2 text-right font-normal">Credit</th>
                  <th className="py-1 pl-2 text-right font-normal">Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-dashed text-muted-foreground">
                  <td className="py-1 pr-2">{formatCalendarDate(from)}</td>
                  <td />
                  <td className="py-1 pr-2">Opening balance</td>
                  <td />
                  <td />
                  <td className="py-1 pl-2 text-right tabular-nums">
                    {formatAmount(account.opening, currency)}
                  </td>
                </tr>
                {account.rows.map((row, index) => (
                  <tr key={`${row.entryId}-${index}`} className="border-b border-dashed">
                    <td className="py-1 pr-2 whitespace-nowrap">{formatCalendarDate(row.date)}</td>
                    <td className="py-1 pr-2">
                      <Link
                        href={`/books/entries/${row.entryId}`}
                        className="underline-offset-4 hover:underline"
                      >
                        #{row.number}
                      </Link>
                    </td>
                    <td className="py-1 pr-2">
                      {row.description}
                      {row.lineDescription && (
                        <span className="text-muted-foreground"> · {row.lineDescription}</span>
                      )}
                    </td>
                    <td className="py-1 pl-2 text-right tabular-nums">{money(row.debit)}</td>
                    <td className="py-1 pl-2 text-right tabular-nums">{money(row.credit)}</td>
                    <td className="py-1 pl-2 text-right tabular-nums">
                      {formatAmount(row.balance, currency)}
                    </td>
                  </tr>
                ))}
                <tr className="font-medium">
                  <td className="py-1.5 pr-2" colSpan={3}>
                    Closing balance
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(account.debits)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{money(account.credits)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {formatAmount(account.closing, currency)}
                  </td>
                </tr>
              </tbody>
            </table>
          </CardContent>
        </Card>
      ))}
      <dl className="flex flex-wrap gap-6 rounded-xl border bg-card px-4 py-3 text-sm">
        <div>
          <dt className="text-muted-foreground">Total debits</dt>
          <dd className="tabular-nums">{formatAmount(ledger.totalDebits, currency)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total credits</dt>
          <dd className="tabular-nums">{formatAmount(ledger.totalCredits, currency)}</dd>
        </div>
      </dl>
      <ReportNote>
        Balances run on each account&apos;s natural side: debits for assets and expenses, credits
        for liabilities, equity and income. Income and expense accounts start each financial year at
        nothing; earlier years&apos; profit is in retained earnings, as on the Balance Sheet.
      </ReportNote>
    </div>
  );
}
