import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { BooksNav } from '@/modules/books/components/books-nav';
import { FbtBenefitForm, FbtCsv, type FbtFormValues } from '@/modules/books/components/fbt-tools';
import { ReportHeader } from '@/modules/books/components/report-parts';
import { FBT_CATEGORIES, FBT_RATES, fbtYearOf } from '@/modules/books/fbt';
import { fbtYearReport, type FbtBenefitRow } from '@/modules/books/fbt-queries';
import { formatAmount } from '@/modules/books/labels';
import { getBooksSettings } from '@/modules/books/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Fringe benefits tax' };

const params = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional().catch(undefined),
});

const amount = (cents: number) =>
  `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;

const text = (value: string | number | boolean | undefined) =>
  value === undefined ? '' : String(value);

const toForm = (benefit: FbtBenefitRow): FbtFormValues => ({
  id: benefit.id,
  recipient: benefit.recipient,
  category: benefit.category,
  description: benefit.description ?? '',
  gstCreditable: benefit.gstCreditable,
  employeeContribution: benefit.employeeContribution === '0.00' ? '' : benefit.employeeContribution,
  baseValue: text(benefit.inputs.baseValue),
  daysAvailable: text(benefit.inputs.daysAvailable),
  heldFourYears: benefit.inputs.heldFourYears === true,
  operatingCosts: text(benefit.inputs.operatingCosts),
  businessUsePercent: text(benefit.inputs.businessUsePercent),
  loanBalance: text(benefit.inputs.loanBalance),
  loanRate: text(benefit.inputs.loanRate),
  loanDays: text(benefit.inputs.loanDays),
  value: text(benefit.inputs.value),
});

export default async function FbtPage({ searchParams }: PageProps<'/books/fbt'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.tax');
  if (!(await getBooksSettings(ctx))) redirect('/books');
  const current = fbtYearOf(zonedToday(ctx.tenant.timezone));
  const year = params.parse(await searchParams).year ?? current;
  const report = await fbtYearReport(ctx, year);
  const money = (cents: number) => formatAmount(amount(cents), ctx.tenant.currency);
  const result = report.result;
  const rates = report.rates;
  const balance = result ? result.fbtCents - report.instalmentsCents : null;

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <ReportHeader
        title="Fringe benefits tax"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name}, FBT year ${formatCalendarDate(report.dates.start)} to ${formatCalendarDate(report.dates.end)}, return due ${formatCalendarDate(report.due.self)} (${formatCalendarDate(report.due.agent)} through a tax agent)`}
        actions={
          <FbtCsv
            fbtYear={year}
            fileName={`fbt-${year}-${year + 1}.csv`}
            rows={report.benefits.map((benefit) => ({
              'Provided to': benefit.recipient,
              Benefit: FBT_CATEGORIES[benefit.category].label,
              Description: benefit.description,
              Type: benefit.gstCreditable ? '1' : '2',
              'Gross value': benefit.grossValue,
              'Employee contribution': benefit.employeeContribution,
              'Taxable value': benefit.taxableValue,
            }))}
          />
        }
      />
      <BooksNav current="/books/fbt" />

      <form
        method="get"
        className="no-print flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1 text-sm">
          FBT year
          <select
            name="year"
            defaultValue={String(year)}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            {FBT_RATES.map((rates) => (
              <option key={rates.year} value={rates.year}>
                1 April {rates.year} to 31 March {rates.year + 1}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm text-primary-foreground"
        >
          Show
        </button>
      </form>

      {!rates ? (
        <Notice tone="warning">Meroidea has no FBT rates for this year yet.</Notice>
      ) : (
        <p className="rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          FBT {rates.rateBasisPoints / 100}%, type 1 gross-up {rates.type1GrossUp / 10_000}, type 2{' '}
          {rates.type2GrossUp / 10_000}, benchmark interest rate {rates.benchmarkBasisPoints / 100}
          %, car parking threshold {money(rates.carParkingThresholdCents)} a day. Leave out minor
          benefits under $300 and exempt benefits; reportable amounts are for people whose benefits
          are more than $2,000 in the year, excluding meal entertainment and car parking.
        </p>
      )}

      {result && (
        <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Type 1 taxable value</dt>
            <dd className="text-lg font-semibold tabular-nums">{money(result.type1Cents)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Type 2 taxable value</dt>
            <dd className="text-lg font-semibold tabular-nums">{money(result.type2Cents)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Fringe benefits taxable amount</dt>
            <dd className="text-lg font-semibold tabular-nums">
              {money(result.taxableAmountCents)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">FBT payable</dt>
            <dd className="text-lg font-semibold tabular-nums">{money(result.fbtCents)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Instalments on lodged BASs (6A less 6B)</dt>
            <dd className="text-lg font-semibold tabular-nums">{money(report.instalmentsCents)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              {balance !== null && balance < 0 ? 'Refund due' : 'Left to pay with the return'}
            </dt>
            <dd className="text-lg font-semibold tabular-nums">
              {balance === null ? '—' : money(Math.abs(balance))}
            </dd>
          </div>
        </dl>
      )}

      {result && result.reportable.length > 0 && (
        <section aria-labelledby="rfba" className="flex flex-col gap-2">
          <h2 id="rfba" className="text-base font-semibold">
            Reportable fringe benefits amounts
          </h2>
          <p className="text-sm text-muted-foreground">
            Reported for each person through Single Touch Payroll for the income year ending 30 June{' '}
            {year + 1}.
          </p>
          <Card>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[28rem] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-2 pr-3 text-left font-normal">Person</th>
                    <th className="py-2 pl-2 text-right font-normal">Taxable value</th>
                    <th className="py-2 pl-2 text-right font-normal">Reportable amount</th>
                  </tr>
                </thead>
                <tbody>
                  {result.reportable.map((row) => (
                    <tr key={row.recipient} className="border-b border-dashed">
                      <td className="py-1.5 pr-3" data-sensitive>
                        {row.recipient}
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {money(row.taxableCents)}
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {money(row.amountCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </section>
      )}

      <section aria-labelledby="benefits" className="flex flex-col gap-2">
        <h2 id="benefits" className="text-base font-semibold">
          Benefits
        </h2>
        {report.benefits.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No benefits recorded for this FBT year. Add one if staff received something other than
            pay.
          </p>
        )}
        {report.benefits.map((benefit) => (
          <details key={benefit.id} className="rounded-xl border bg-card p-4 text-sm">
            <summary className="flex cursor-pointer flex-wrap items-center gap-2">
              <span className="font-medium" data-sensitive>
                {benefit.recipient}
              </span>
              <span>{FBT_CATEGORIES[benefit.category].label}</span>
              <span className="text-muted-foreground">type {benefit.gstCreditable ? 1 : 2}</span>
              <span className="ml-auto tabular-nums">
                {formatAmount(benefit.taxableValue, ctx.tenant.currency)}
              </span>
            </summary>
            <div className="mt-3">
              <FbtBenefitForm
                initial={toForm(benefit)}
                fbtYear={year}
                people={report.people}
                daysInYear={report.dates.days}
              />
            </div>
          </details>
        ))}
        {rates && (
          <Card>
            <CardContent className="flex flex-col gap-3">
              <h3 className="font-medium">Add a benefit</h3>
              <FbtBenefitForm
                initial={null}
                daysInYear={report.dates.days}
                fbtYear={year}
                people={report.people}
              />
            </CardContent>
          </Card>
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        Cars on the statutory formula: 20% of the base value for the days available, a third off the
        base value once held four full FBT years. Operating cost method: the private share of the
        year’s costs. Loans: the benchmark rate less the rate charged, on the balance, for the days
        it ran. Other benefits are entered at their taxable value. Employee contributions come off.
        This is a worksheet for the return; lodge it through Online services for business or your
        agent.
      </p>
    </div>
  );
}
