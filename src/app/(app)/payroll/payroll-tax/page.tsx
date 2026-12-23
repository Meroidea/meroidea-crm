import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { PageHeader } from '@/components/data/page-header';
import { PrintButton } from '@/components/data/print-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import {
  DefaultStateForm,
  PersonStateSelect,
  RecordReturnForm,
  RegistrationForm,
  VoidReturnForm,
} from '@/modules/payroll/components/payroll-tax-tools';
import { daysInFinancialYear, STATE_NAMES, toCents } from '@/modules/payroll/payroll-tax';
import { payrollTaxYear, type PayrollTaxPeriod } from '@/modules/payroll/payroll-tax-queries';
import { financialYearOf } from '@/modules/payroll/stp-report';
import { centsToAmount } from '@/modules/roster/rules';
import { requirePermission, requireTenantContext } from '@/server/context';
import { zonedToday } from '@/lib/dates';

export const metadata: Metadata = { title: 'Payroll tax' };

const params = z.object({
  year: z.iso
    .date()
    .refine((value) => value.endsWith('-07-01'))
    .optional()
    .catch(undefined),
});

export default async function PayrollTaxPage({ searchParams }: PageProps<'/payroll/payroll-tax'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'payroll.manage');
  const current = financialYearOf(zonedToday(ctx.tenant.timezone));
  const yearStart = params.parse(await searchParams).year ?? current.start;
  const data = await payrollTaxYear(ctx, yearStart);
  const money = (cents: number) => formatMoney(centsToAmount(cents), ctx.tenant.currency);
  const years = [0, 1, 2].map((back) =>
    financialYearOf(`${Number(current.start.slice(0, 4)) - back}-07-01`),
  );
  const daysInYear = daysInFinancialYear(data.year.start);
  const unplaced = data.people.filter((person) => person.state === null);

  const taxCell = (period: PayrollTaxPeriod) =>
    period.result.status === 'computed' ? (
      <span className="tabular-nums">{money(period.result.taxCents)}</span>
    ) : (
      <span className="text-xs text-destructive">{period.result.reason}</span>
    );

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/payroll" className="underline-offset-4 hover:underline">
          Payroll
        </Link>{' '}
        / Payroll tax
      </nav>
      <PageHeader
        title="Payroll tax"
        description={`${ctx.tenant.legalName ?? ctx.tenant.name}, financial year ${data.year.label}`}
        actions={<PrintButton />}
      />
      <form
        method="get"
        className="no-print flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1 text-sm">
          Financial year
          <select
            name="year"
            defaultValue={data.year.start}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            {years.map((year) => (
              <option key={year.start} value={year.start}>
                {year.label}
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

      <Notice tone="info" title="How payroll tax is worked out" dismissible>
        Worked out from released payslips by payment date: wages before salary sacrifice plus the
        employer’s super, less paid parental leave. Each state taxes wages above its share of the
        threshold (its part of your Australian wages). Lodge with each revenue office and record
        each return here; the annual reconciliation takes off what the monthly returns paid. Grouped
        businesses, contractors deemed employees and fringe benefits need a person’s figures: add
        them as other wages on the return.
      </Notice>

      <Card className="no-print">
        <CardContent className="flex flex-col gap-4">
          <h2 className="font-medium">Registrations</h2>
          <DefaultStateForm defaultState={data.defaultState} />
          {data.registrations.map((registration) => (
            <div key={registration.id} className="border-t py-3 first:border-t-0 first:pt-0">
              <p className="mb-2 text-sm font-medium">{STATE_NAMES[registration.state]}</p>
              <RegistrationForm
                yearStart={data.year.start}
                taken={[]}
                initial={{
                  state: registration.state,
                  monthlyReturns: registration.monthlyReturns,
                  concession: registration.concession,
                  groupDeduction: registration.groupDeduction ?? '',
                  enteredThreshold: registration.enteredThreshold ?? '',
                  enteredRate: registration.enteredRate ?? '',
                }}
              />
            </div>
          ))}
          <div className="rounded-lg border border-dashed p-3">
            <p className="mb-2 text-sm font-medium">Register in another state</p>
            <RegistrationForm
              yearStart={data.year.start}
              initial={null}
              taken={data.registrations.map((row) => row.state)}
            />
          </div>
          {data.unregisteredWithWages.length > 0 && (
            <p className="text-sm text-destructive">
              Wages were paid in {data.unregisteredWithWages.map((s) => STATE_NAMES[s]).join(', ')}{' '}
              without a registration here. Check whether you must register there.
            </p>
          )}
        </CardContent>
      </Card>

      <section aria-labelledby="people" className="flex flex-col gap-2">
        <h2 id="people" className="text-base font-semibold">
          Where people work
        </h2>
        {unplaced.length > 0 && (
          <p className="text-sm text-destructive">
            {unplaced.length} {unplaced.length === 1 ? 'person has' : 'people have'} no state: set
            the business default or each person’s state, or their wages count in no state.
          </p>
        )}
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-normal">Person</th>
                  <th className="py-2 pl-2 text-right font-normal">Taxable wages this year</th>
                  <th className="py-2 pl-2 text-left font-normal">State</th>
                </tr>
              </thead>
              <tbody>
                {data.people.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-muted-foreground">
                      No payslips released in this financial year.
                    </td>
                  </tr>
                )}
                {data.people.map((person) => (
                  <tr key={person.employeeId} className="border-b border-dashed">
                    <td className="py-1.5 pr-3" data-sensitive>
                      {person.name}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(person.wagesCents)}
                    </td>
                    <td className="py-1.5 pl-2">
                      <PersonStateSelect
                        employeeId={person.employeeId}
                        name={person.name}
                        state={person.assigned ? person.state : null}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>

      {data.states.map((state) => {
        const registration = state.registration;
        const rules = state.rules;
        const entered =
          registration?.enteredThreshold && registration.enteredRate
            ? {
                thresholdCents: toCents(registration.enteredThreshold),
                basisPoints: Math.round(Number(registration.enteredRate) * 10_000) / 100,
              }
            : null;
        const group = registration?.groupDeduction ? toCents(registration.groupDeduction) : null;
        const annualTax =
          state.annual.result.status === 'computed' ? state.annual.result.taxCents : null;
        const shownMonths = registration?.monthlyReturns ? state.months.slice(0, 11) : [];
        return (
          <section
            key={state.state}
            aria-labelledby={`state-${state.state}`}
            className="flex flex-col gap-2"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={`state-${state.state}`} className="text-base font-semibold">
                {STATE_NAMES[state.state]}
              </h2>
              {registration ? (
                <Badge variant="secondary">
                  {registration.monthlyReturns ? 'Monthly returns' : 'Annual return'}
                </Badge>
              ) : (
                <Badge variant="destructive">Not registered</Badge>
              )}
              {rules && !rules.confirmed && (
                <Badge variant="outline">Rate and threshold entered by you</Badge>
              )}
            </div>
            {rules && (
              <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                {rules.notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
                <p className="mt-1">
                  Source:{' '}
                  {rules.sources.map((source, index) => (
                    <span key={source}>
                      {index > 0 && ', '}
                      <a href={source} className="underline" rel="noreferrer" target="_blank">
                        {new URL(source).hostname}
                      </a>
                    </span>
                  ))}
                </p>
              </div>
            )}
            <Card>
              <CardContent className="overflow-x-auto">
                <table className="w-full min-w-[48rem] text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="py-2 pr-3 text-left font-normal">Return</th>
                      <th className="py-2 pl-2 text-right font-normal">Taxable wages</th>
                      <th className="py-2 pl-2 text-right font-normal">Parental leave (exempt)</th>
                      <th className="py-2 pl-2 text-right font-normal">Deduction</th>
                      <th className="py-2 pl-2 text-right font-normal">Tax</th>
                      <th className="py-2 pl-2 text-left font-normal">Recorded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...shownMonths, state.annual].map((period) => {
                      const ended = period.end < data.today;
                      const days =
                        period.kind === 'monthly' ? Number(period.end.slice(8, 10)) : null;
                      return (
                        <tr
                          key={period.kind + period.start}
                          className="border-b border-dashed align-top"
                        >
                          <td className="py-1.5 pr-3">
                            {period.kind === 'annual' ? 'Annual reconciliation' : period.label}
                            {period.workersCompCents > 0 && (
                              <span className="block text-xs text-muted-foreground">
                                Includes {money(period.workersCompCents)} workers’ compensation:
                                check it is taxable in this state
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 pl-2 text-right tabular-nums">
                            {money(period.stateCents)}
                          </td>
                          <td className="py-1.5 pl-2 text-right tabular-nums">
                            {money(period.parentalLeaveCents)}
                          </td>
                          <td className="py-1.5 pl-2 text-right tabular-nums">
                            {period.result.status === 'computed'
                              ? money(period.result.deductionCents)
                              : '—'}
                          </td>
                          <td className="py-1.5 pl-2 text-right">
                            {taxCell(period)}
                            {period.result.status === 'computed' &&
                              period.result.warnings.map((warning) => (
                                <span key={warning} className="block text-xs text-destructive">
                                  {warning}
                                </span>
                              ))}
                          </td>
                          <td className="py-1.5 pl-2">
                            {period.recorded ? (
                              <div className="flex flex-col gap-1">
                                <span>
                                  {formatCalendarDate(period.recorded.lodgedOn)},{' '}
                                  {money(toCents(period.recorded.tax))}
                                </span>
                                <VoidReturnForm id={period.recorded.id} />
                              </div>
                            ) : registration && ended ? (
                              <details>
                                <summary className="cursor-pointer text-sm underline-offset-4 hover:underline">
                                  Record
                                </summary>
                                <div className="mt-2 w-[min(40rem,80vw)]">
                                  <RecordReturnForm
                                    inputs={{
                                      state: state.state,
                                      kind: period.kind,
                                      yearStart: data.year.start,
                                      periodStart: period.start,
                                      periodLabel: period.label,
                                      stateCents: period.stateCents,
                                      australianCents: period.australianCents,
                                      australianAnnualCents: period.australianAnnualCents,
                                      days,
                                      daysInYear,
                                      entered,
                                      concession: registration.concession,
                                      groupDeductionCents: group,
                                      today: data.today,
                                    }}
                                  />
                                </div>
                              </details>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                {ended ? 'Register to record' : 'Period running'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {registration?.monthlyReturns && annualTax !== null && (
                  <p className="mt-3 text-sm">
                    Annual tax {money(annualTax)} less monthly returns recorded{' '}
                    {money(state.recordedMonthlyTaxCents)}:{' '}
                    <span className="font-semibold">
                      {annualTax - state.recordedMonthlyTaxCents >= 0
                        ? `${money(annualTax - state.recordedMonthlyTaxCents)} to pay`
                        : `${money(state.recordedMonthlyTaxCents - annualTax)} to be refunded`}
                    </span>{' '}
                    with the annual reconciliation.
                  </p>
                )}
                <p className="mt-2 text-xs text-muted-foreground">
                  Monthly returns judge the taper and rate on the year’s Australian wages estimated
                  from the months so far; the annual reconciliation uses the actual year. June is on
                  the annual reconciliation.
                </p>
              </CardContent>
            </Card>
          </section>
        );
      })}
    </div>
  );
}
