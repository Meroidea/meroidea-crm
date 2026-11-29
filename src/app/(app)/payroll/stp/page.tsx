import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { PageHeader } from '@/components/data/page-header';
import { PrintButton } from '@/components/data/print-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { centsToAmount } from '@/modules/roster/rules';
import { StpCsv } from '@/modules/payroll/components/stp-csv';
import {
  ALLOWANCE_TYPES,
  DEDUCTION_TYPES,
  EMPLOYMENT_BASIS,
  PAID_LEAVE_TYPES,
  SALARY_SACRIFICE_TYPES,
} from '@/modules/payroll/stp';
import { financialYearOf, totalPaidCents, type StpYtd } from '@/modules/payroll/stp-report';
import { reconciles, stpYearReport, type StpPayee } from '@/modules/payroll/stp-queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Single Touch Payroll' };

const params = z.object({
  year: z.iso
    .date()
    .refine((value) => value.endsWith('-07-01'))
    .optional()
    .catch(undefined),
});

const sum = (record: Partial<Record<string, number>>) =>
  Object.values(record).reduce<number>((total, value) => total + (value ?? 0), 0);

/** Every amount STP Phase 2 reports for one person, with its code: the income statement. */
function breakdown(ytd: StpYtd): { label: string; code: string; cents: number }[] {
  const rows: { label: string; code: string; cents: number }[] = [
    { label: 'Gross (salary and wages)', code: 'Gross', cents: ytd.grossCents },
    { label: 'Overtime', code: 'Overtime', cents: ytd.overtimeCents },
    { label: 'Bonuses and commissions', code: 'Bonuses', cents: ytd.bonusesCents },
    { label: 'Directors’ fees', code: 'Directors', cents: ytd.directorsFeesCents },
  ];
  for (const [code, cents] of Object.entries(ytd.paidLeaveCents)) {
    rows.push({
      label: `Paid leave: ${PAID_LEAVE_TYPES[code as keyof typeof PAID_LEAVE_TYPES].label}`,
      code: `Leave ${code}`,
      cents: cents ?? 0,
    });
  }
  for (const [code, cents] of Object.entries(ytd.allowanceCents)) {
    rows.push({
      label: `Allowance: ${ALLOWANCE_TYPES[code as keyof typeof ALLOWANCE_TYPES].label}`,
      code: `Allowance ${code}`,
      cents: cents ?? 0,
    });
  }
  rows.push(
    { label: SALARY_SACRIFICE_TYPES.S, code: 'Sacrifice S', cents: ytd.salarySacrificeCents.S },
    { label: SALARY_SACRIFICE_TYPES.O, code: 'Sacrifice O', cents: ytd.salarySacrificeCents.O },
  );
  for (const [code, cents] of Object.entries(ytd.deductionCents)) {
    rows.push({
      label: `Deduction: ${DEDUCTION_TYPES[code as keyof typeof DEDUCTION_TYPES]}`,
      code: `Deduction ${code}`,
      cents: cents ?? 0,
    });
  }
  rows.push(
    { label: 'PAYG withheld', code: 'PAYGW', cents: ytd.paygWithheldCents },
    { label: 'Qualifying earnings', code: 'Super Q', cents: ytd.qualifyingEarningsCents },
    { label: 'Super Guarantee liability', code: 'Super L', cents: ytd.superGuaranteeCents },
    { label: 'Reportable employer super contributions', code: 'RESC', cents: ytd.rescCents },
  );
  return rows.filter((row) => row.cents !== 0 || row.code === 'Gross' || row.code === 'PAYGW');
}

function payeeRow(payee: StpPayee) {
  const { ytd } = payee;
  return {
    Employee: payee.name,
    'Employment basis': payee.status?.basis ?? '',
    'Tax treatment': payee.status?.taxTreatment ?? '',
    Payslips: payee.payslips,
    Gross: centsToAmount(ytd.grossCents),
    Overtime: centsToAmount(ytd.overtimeCents),
    'Bonuses and commissions': centsToAmount(ytd.bonusesCents),
    'Directors fees': centsToAmount(ytd.directorsFeesCents),
    ...Object.fromEntries(
      (Object.keys(PAID_LEAVE_TYPES) as (keyof typeof PAID_LEAVE_TYPES)[]).map((code) => [
        `Paid leave ${code}`,
        centsToAmount(ytd.paidLeaveCents[code] ?? 0),
      ]),
    ),
    ...Object.fromEntries(
      (Object.keys(ALLOWANCE_TYPES) as (keyof typeof ALLOWANCE_TYPES)[]).map((code) => [
        `Allowance ${code}`,
        centsToAmount(ytd.allowanceCents[code] ?? 0),
      ]),
    ),
    'Salary sacrifice S': centsToAmount(ytd.salarySacrificeCents.S),
    'Salary sacrifice O': centsToAmount(ytd.salarySacrificeCents.O),
    ...Object.fromEntries(
      (Object.keys(DEDUCTION_TYPES) as (keyof typeof DEDUCTION_TYPES)[]).map((code) => [
        `Deduction ${code}`,
        centsToAmount(ytd.deductionCents[code] ?? 0),
      ]),
    ),
    'PAYG withheld': centsToAmount(ytd.paygWithheldCents),
    'Qualifying earnings (Q)': centsToAmount(ytd.qualifyingEarningsCents),
    'Super Guarantee liability (L)': centsToAmount(ytd.superGuaranteeCents),
    RESC: centsToAmount(ytd.rescCents),
  };
}

export default async function StpPage({ searchParams }: PageProps<'/payroll/stp'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'payroll.manage');
  const today = zonedToday(ctx.tenant.timezone);
  const current = financialYearOf(today);
  const yearStart = params.parse(await searchParams).year ?? current.start;
  const report = await stpYearReport(ctx, yearStart);
  const money = (cents: number) => formatMoney(centsToAmount(cents), ctx.tenant.currency);
  const { totals } = report;
  const notReady = report.payees.filter((payee) => (payee.status?.missing.length ?? 0) > 0);
  const unbalanced = report.payees.filter((payee) => !reconciles(payee));
  const years = [0, 1, 2, 3].map((back) => {
    const start = `${Number(current.start.slice(0, 4)) - back}-07-01`;
    return financialYearOf(start);
  });

  const checks: { ok: boolean; text: string }[] = [
    {
      ok: report.payer.abnValid,
      text: report.payer.abn
        ? report.payer.abnValid
          ? `Payer ABN ${report.payer.abn} passes the ABN check.`
          : `Payer ABN ${report.payer.abn} fails the ABN check. Ask the platform owner to correct it.`
        : 'No payer ABN is recorded. The platform owner records it in the console.',
    },
    report.canSeeStaff
      ? {
          ok: notReady.length === 0,
          text:
            report.payees.length === 0
              ? 'No one was paid in this financial year.'
              : notReady.length === 0
                ? report.canSeeTax
                  ? 'Every payee has the details STP needs.'
                  : 'Every payee has the details STP needs, apart from tax declarations, which you cannot see.'
                : `${notReady.length} ${notReady.length === 1 ? 'payee is' : 'payees are'} missing details STP needs (listed below).`,
        }
      : {
          ok: false,
          text: 'Payee details are not checked: that needs permission to manage staff.',
        },
    {
      ok: report.unreleased === 0,
      text:
        report.unreleased === 0
          ? 'No payslip dated in this year is waiting to be released.'
          : `${report.unreleased} payslip${report.unreleased === 1 ? '' : 's'} dated in this year ${report.unreleased === 1 ? 'is' : 'are'} not released, so not counted here.`,
    },
    {
      ok: unbalanced.length === 0,
      text:
        unbalanced.length === 0
          ? 'Every amount paid is in exactly one STP category.'
          : `${unbalanced.length} payee${unbalanced.length === 1 ? '’s' : 's’'} categories do not add back to their payslips’ gross. Check their pay items.`,
    },
    ...(totals.unitemisedPayslips > 0
      ? [
          {
            ok: false,
            text: `${totals.unitemisedPayslips} payslip${totals.unitemisedPayslips === 1 ? ' has' : 's have'} no pay lines (made before payslips were itemised). Their whole gross is counted as salary and wages and left out of qualifying earnings: check what was paid and correct the STP figures where needed.`,
          },
        ]
      : []),
  ];

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/payroll" className="underline-offset-4 hover:underline">
          Payroll
        </Link>{' '}
        / Single Touch Payroll
      </nav>
      <PageHeader
        title="Single Touch Payroll"
        description={`${report.payer.name} · financial year ${report.year.label} (${formatCalendarDate(report.year.start)} to ${formatCalendarDate(report.year.end)})`}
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
            defaultValue={report.year.start}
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

      <div
        role="note"
        className="rounded-xl border border-warning-border bg-warning p-4 text-sm text-warning-text"
      >
        <p className="font-medium">Meroidea does not send these reports to the ATO yet.</p>
        <p className="mt-1">
          STP reports must be lodged through STP-enabled software or a sending service on or before
          each payday. Until Meroidea connects one, lodge through such a product or your registered
          agent, using these figures. The finalisation declaration for {report.year.label} is due by{' '}
          {formatCalendarDate(report.finalisationDue)} (30 September for closely held payees).
        </p>
      </div>

      <section aria-labelledby="checks" className="flex flex-col gap-2">
        <h2 id="checks" className="text-base font-semibold">
          Before you report
        </h2>
        <ul className="flex flex-col gap-1.5 rounded-xl border bg-card p-4 text-sm">
          {checks.map((check) => (
            <li key={check.text} className="flex gap-2">
              <Badge variant={check.ok ? 'secondary' : 'destructive'} className="shrink-0">
                {check.ok ? 'OK' : 'Check'}
              </Badge>
              <span>{check.text}</span>
            </li>
          ))}
        </ul>
      </section>

      <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <div>
          <dt className="text-muted-foreground">Total paid</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(report.paidCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Gross (STP)</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(totals.grossCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">PAYG withheld</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(totals.paygWithheldCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Qualifying earnings</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {money(totals.qualifyingEarningsCents)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Super Guarantee</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {money(totals.superGuaranteeCents)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Wages for BAS W1</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {money(report.paidCents - report.salarySacrificeCents)}
          </dd>
        </div>
      </dl>

      <section aria-labelledby="payees" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="payees" className="text-base font-semibold">
            Payees, year to date
          </h2>
          <StpCsv
            yearStart={report.year.start}
            kind="payees"
            fileName={`stp-payees-${report.year.label}.csv`}
            rows={report.payees.map(payeeRow)}
            label="Payees CSV"
          />
        </div>
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[52rem] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-normal">Payee</th>
                  <th className="py-2 pl-2 text-left font-normal">Basis</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Gross</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Overtime</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Paid leave</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Allowances</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">PAYGW</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Super L</th>
                  <th className="py-2 pl-2 text-left font-normal">Ready</th>
                </tr>
              </thead>
              <tbody>
                {report.payees.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-muted-foreground">
                      No payslips released in this financial year.
                    </td>
                  </tr>
                )}
                {report.payees.map((payee) => (
                  <tr key={payee.employeeId} className="border-b border-dashed align-top">
                    <td className="py-1.5 pr-3" data-sensitive>
                      {payee.name}
                    </td>
                    <td className="py-1.5 pl-2">
                      {payee.status?.basis ? EMPLOYMENT_BASIS[payee.status.basis] : '—'}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(payee.ytd.grossCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(payee.ytd.overtimeCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(sum(payee.ytd.paidLeaveCents))}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(sum(payee.ytd.allowanceCents))}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(payee.ytd.paygWithheldCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(payee.ytd.superGuaranteeCents)}
                    </td>
                    <td className="py-1.5 pl-2">
                      {payee.status === null ? (
                        <span className="text-muted-foreground">Not checked</span>
                      ) : payee.status.missing.length === 0 ? (
                        <Badge variant="secondary">Ready</Badge>
                      ) : (
                        <span className="text-destructive">
                          Missing: {payee.status.missing.join('; ')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>

      {report.payees.length > 0 && (
        <section aria-labelledby="statements" className="flex flex-col gap-2">
          <h2 id="statements" className="text-base font-semibold">
            Income statements, as STP would report them
          </h2>
          <div className="flex flex-col gap-2">
            {report.payees.map((payee) => (
              <details key={payee.employeeId} className="rounded-xl border bg-card p-4 text-sm">
                <summary className="cursor-pointer font-medium" data-sensitive>
                  {payee.name}
                  <span className="ml-2 font-normal text-muted-foreground">
                    {payee.payslips} payslip{payee.payslips === 1 ? '' : 's'},{' '}
                    {formatCalendarDate(payee.firstPaid)} to {formatCalendarDate(payee.lastPaid)}
                    {payee.status?.taxTreatment
                      ? ` · tax treatment ${payee.status.taxTreatment}`
                      : ''}
                  </span>
                </summary>
                <table className="mt-3 w-full text-sm">
                  <tbody>
                    {breakdown(payee.ytd).map((row) => (
                      <tr key={row.code} className="border-b border-dashed">
                        <td className="py-1 pr-3">{row.label}</td>
                        <td className="py-1 pr-3 text-xs text-muted-foreground">{row.code}</td>
                        <td className="py-1 text-right tabular-nums">{money(row.cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!reconciles(payee) && (
                  <p className="mt-2 text-destructive">
                    These add to {money(totalPaidCents(payee.ytd))}, but the payslips paid{' '}
                    {money(payee.payslipGrossCents)}.
                  </p>
                )}
              </details>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="events" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="events" className="text-base font-semibold">
            Pay events
          </h2>
          <StpCsv
            yearStart={report.year.start}
            kind="pay_events"
            fileName={`stp-pay-events-${report.year.label}.csv`}
            rows={report.events.map((event) => ({
              'Payment date': event.paymentDate,
              Payees: event.payees,
              'Gross paid': centsToAmount(event.grossCents),
              'Salary sacrifice': centsToAmount(event.salarySacrificeCents),
              'PAYG withheld': centsToAmount(event.paygWithheldCents),
              'Super Guarantee': centsToAmount(event.superGuaranteeCents),
            }))}
            label="Pay events CSV"
          />
        </div>
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-normal">Payment date (report by)</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Payees</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">Gross paid</th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">
                    PAYG withheld
                  </th>
                  <th className="py-2 pl-2 text-right font-normal whitespace-nowrap">
                    Super Guarantee
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.events.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-muted-foreground">
                      No pay events in this financial year.
                    </td>
                  </tr>
                )}
                {report.events.map((event) => (
                  <tr key={event.paymentDate} className="border-b border-dashed">
                    <td className="py-1.5 pr-3">{formatCalendarDate(event.paymentDate)}</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">{event.payees}</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(event.grossCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(event.paygWithheldCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(event.superGuaranteeCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>

      <p className="text-xs text-muted-foreground">
        From payslips released in Meroidea, by payment date. Gross is reported before salary
        sacrifice, without the amounts reported on their own lines (STP Phase 2); BAS W1 is total
        paid less salary sacrifice. Qualifying earnings are the earnings marked superable, before
        salary sacrifice. Employment termination payments, lump sums and fringe benefits are not
        produced by Meroidea payroll and must be reported separately if paid.
      </p>
    </div>
  );
}
