import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { formatCalendarDate } from '@/lib/format';
import { zonedToday } from '@/lib/dates';
import { BooksNav } from '@/modules/books/components/books-nav';
import { ReportHeader } from '@/modules/books/components/report-parts';
import {
  ExclusionToggle,
  SortPayeeButtons,
  TparCsv,
  TparPayeeForm,
  type PayeeFormValues,
} from '@/modules/books/components/tpar-tools';
import { formatAmount } from '@/modules/books/labels';
import { getBooksSettings } from '@/modules/books/queries';
import { TPAR_INDUSTRIES } from '@/modules/books/tpar';
import { tparReport, type TparPayee } from '@/modules/books/tpar-queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Taxable payments annual report' };

const params = z.object({
  year: z.iso
    .date()
    .refine((value) => value.endsWith('-07-01'))
    .optional()
    .catch(undefined),
});

const toForm = (payee: TparPayee): PayeeFormValues => ({
  id: payee.id,
  name: payee.name,
  abn: payee.abn ?? '',
  addressLine1: payee.addressLine1 ?? '',
  addressLine2: payee.addressLine2 ?? '',
  suburb: payee.suburb ?? '',
  state: payee.state ?? '',
  postcode: payee.postcode ?? '',
  phone: payee.phone ?? '',
  reportable: payee.reportable,
});

const amount = (cents: number) =>
  `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;

export default async function TparPage({ searchParams }: PageProps<'/books/reports/tpar'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.tax');
  if (!(await getBooksSettings(ctx))) redirect('/books');
  const today = zonedToday(ctx.tenant.timezone);
  const thisYear =
    Number(today.slice(5, 7)) >= 7 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;
  // The report most often prepared is last financial year's, due in August.
  const yearStart = params.parse(await searchParams).year ?? `${thisYear - 1}-07-01`;
  const report = await tparReport(ctx, yearStart);
  const money = (cents: number) => formatAmount(amount(cents), ctx.tenant.currency);
  const notReportable = report.payees.filter((payee) => !payee.reportable);
  const reportable = report.rows.filter((row) => row.grossCents > 0);
  const incomplete = reportable.filter((row) => row.missing.length > 0);

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <ReportHeader
        title="Taxable payments annual report"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name} · payments made 1 July ${report.year.start.slice(0, 4)} to 30 June ${report.year.end.slice(0, 4)} · due ${formatCalendarDate(report.dueDate)}`}
        actions={
          <TparCsv
            yearStart={report.year.start}
            fileName={`tpar-${report.year.label}.csv`}
            rows={reportable.map((row) => ({
              ABN: row.payee.abn,
              Name: row.payee.name,
              'Address line 1': row.payee.addressLine1,
              'Address line 2': row.payee.addressLine2,
              Suburb: row.payee.suburb,
              State: row.payee.state,
              Postcode: row.payee.postcode,
              Phone: row.payee.phone,
              'Gross amount paid (including GST)': amount(row.grossCents),
              'Total GST': amount(row.gstCents),
              'Total tax withheld (no ABN)': amount(row.withheldCents),
            }))}
          />
        }
      />
      <BooksNav current="/books/reports" />

      <form
        method="get"
        className="no-print flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1 text-sm">
          Financial year
          <select
            name="year"
            defaultValue={report.year.start}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            {[0, 1, 2, 3].map((back) => {
              const start = thisYear - back;
              return (
                <option key={start} value={`${start}-07-01`}>
                  {start}–{String((start + 1) % 100).padStart(2, '0')}
                </option>
              );
            })}
          </select>
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm text-primary-foreground"
        >
          Show
        </button>
      </form>

      <Card>
        <CardContent className="flex flex-col gap-2 text-sm">
          <h2 className="font-medium">Who lodges</h2>
          <p className="text-muted-foreground">
            The business lodges if it provides one of these services and pays contractors to provide
            them, whether or not it is registered for GST:
          </p>
          <ul className="list-disc pl-5">
            {Object.values(TPAR_INDUSTRIES).map((industry) => (
              <li key={industry.label}>
                <span className="font-medium">{industry.label}</span>: when {industry.test}.
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            Report payments made in the year for those services. Leave off payments for materials
            only and labour incidental to materials; an invoice for labour and materials is reported
            in full. Lodge through Online services for business, your agent, or business software by
            28 August; paper is no longer accepted.
          </p>
        </CardContent>
      </Card>

      <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Contractors to report</dt>
          <dd className="text-lg font-semibold">{reportable.length}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Gross paid (including GST)</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(report.totals.grossCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">GST</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(report.totals.gstCents)}</dd>
        </div>
      </dl>
      {incomplete.length > 0 && (
        <p className="rounded-lg border border-warning-border bg-warning px-4 py-3 text-sm text-warning-text">
          {incomplete.length} contractor{incomplete.length === 1 ? ' is' : 's are'} missing details
          the report needs. Complete them below before lodging.
        </p>
      )}

      {report.unsorted.length > 0 && (
        <section aria-labelledby="unsorted" className="flex flex-col gap-2">
          <h2 id="unsorted" className="text-base font-semibold">
            Paid this year, not yet sorted
          </h2>
          <p className="text-sm text-muted-foreground">
            Suppliers and payees paid in the year. Say which are contractors for the services above;
            the rest stay off the report.
          </p>
          <Card>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <tbody>
                  {report.unsorted.map((item) => (
                    <tr key={item.name} className="border-b border-dashed">
                      <td className="py-1.5 pr-3">{item.name}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {money(item.grossCents)}
                        <span className="block text-xs text-muted-foreground">
                          {item.payments} payment{item.payments === 1 ? '' : 's'}
                        </span>
                      </td>
                      <td className="py-1.5 pl-2">
                        <SortPayeeButtons name={item.name} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>
      )}

      <section aria-labelledby="contractors" className="flex flex-col gap-2">
        <h2 id="contractors" className="text-base font-semibold">
          Contractors
        </h2>
        {report.rows.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No payments to contractors marked for the report in this year.
          </p>
        )}
        {report.rows.map((row) => (
          <details key={row.payee.id} className="rounded-xl border bg-card p-4 text-sm">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2">
              <span className="font-medium">{row.payee.name}</span>
              <span className="tabular-nums">{money(row.grossCents)}</span>
              <span className="text-muted-foreground tabular-nums">GST {money(row.gstCents)}</span>
              {row.missing.length > 0 ? (
                <Badge variant="destructive">Missing: {row.missing.join(', ')}</Badge>
              ) : (
                <Badge variant="secondary">Ready</Badge>
              )}
            </summary>
            <div className="mt-3 flex flex-col gap-4">
              <TparPayeeForm initial={toForm(row.payee)} />
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-1.5 pr-3 text-left font-normal">Paid</th>
                    <th className="py-1.5 pl-2 text-left font-normal">From</th>
                    <th className="py-1.5 pl-2 text-right font-normal">Gross</th>
                    <th className="py-1.5 pl-2 text-right font-normal">GST</th>
                    <th className="py-1.5 pl-2 text-left font-normal" />
                  </tr>
                </thead>
                <tbody>
                  {row.payments.map((payment) => (
                    <tr
                      key={`${payment.source}-${payment.sourceId}-${payment.date}-${payment.grossCents}`}
                      className="border-b border-dashed"
                    >
                      <td className="py-1.5 pr-3">{formatCalendarDate(payment.date)}</td>
                      <td className="py-1.5 pl-2">
                        {payment.source === 'bill' ? 'Bill payment' : 'Money out'}
                      </td>
                      <td
                        className={`py-1.5 pl-2 text-right tabular-nums ${payment.excluded ? 'text-muted-foreground line-through' : ''}`}
                      >
                        {money(payment.grossCents)}
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {money(payment.gstCents)}
                      </td>
                      <td className="py-1.5 pl-2">
                        <ExclusionToggle
                          source={payment.source}
                          sourceId={payment.sourceId}
                          excluded={payment.excluded}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </section>

      <details className="rounded-xl border bg-card p-4 text-sm">
        <summary className="cursor-pointer font-medium">Add a contractor by hand</summary>
        <div className="mt-3">
          <TparPayeeForm
            initial={{
              id: null,
              name: '',
              abn: '',
              addressLine1: '',
              addressLine2: '',
              suburb: '',
              state: '',
              postcode: '',
              phone: '',
              reportable: true,
            }}
          />
        </div>
      </details>

      {notReportable.length > 0 && (
        <details className="rounded-xl border bg-card p-4 text-sm">
          <summary className="cursor-pointer font-medium">
            Not reportable ({notReportable.length})
          </summary>
          <div className="mt-3 flex flex-col gap-4">
            {notReportable.map((payee) => (
              <TparPayeeForm key={payee.id} initial={toForm(payee)} />
            ))}
          </div>
        </details>
      )}

      <p className="text-xs text-muted-foreground">
        From bill payments (each with its share of the bill’s GST) and money out recorded in the
        books, by the date paid, matched to contractors by name. Meroidea does not withhold tax from
        contractors; if you withheld because no ABN was quoted, add it when you lodge.
      </p>
    </div>
  );
}
