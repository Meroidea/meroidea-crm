import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import type { PayslipLine } from './lines';
import {
  daysInFinancialYear,
  PAYROLL_TAX_STATES,
  payrollTax,
  payslipWages,
  rulesFor,
  type PayrollTaxResult,
  type PayrollTaxState,
  type StateRules,
  type UnconfirmedState,
} from './payroll-tax';
import { financialYearOf, toCents } from './stp-report';

export type PayrollTaxRegistration = {
  id: string;
  state: PayrollTaxState;
  monthlyReturns: boolean;
  concession: boolean;
  groupDeduction: string | null;
  enteredThreshold: string | null;
  enteredRate: string | null;
};

export type PayrollTaxReturnRow = {
  id: string;
  state: PayrollTaxState;
  kind: 'monthly' | 'annual';
  periodStart: string;
  periodEnd: string;
  payslipWages: string;
  otherWages: string;
  australianWages: string;
  deduction: string;
  tax: string;
  lodgedOn: string;
  reference: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
};

export type PayrollTaxPeriod = {
  kind: 'monthly' | 'annual';
  start: string;
  end: string;
  label: string;
  /** Taxable wages from payslips in this state, and in all states. */
  stateCents: number;
  australianCents: number;
  parentalLeaveCents: number;
  workersCompCents: number;
  /** The Australian wages for the year the taper and rate are judged on (an estimate monthly). */
  australianAnnualCents: number;
  annualIsEstimate: boolean;
  result: PayrollTaxResult;
  recorded: PayrollTaxReturnRow | null;
};

export type PayrollTaxStateYear = {
  state: PayrollTaxState;
  rules: StateRules | UnconfirmedState | null;
  registration: PayrollTaxRegistration | null;
  months: PayrollTaxPeriod[];
  annual: PayrollTaxPeriod;
  /** Tax on the monthly returns recorded for the year: the annual reconciliation takes it off. */
  recordedMonthlyTaxCents: number;
};

export type PayrollTaxYear = {
  year: { start: string; end: string; label: string };
  today: string;
  defaultState: PayrollTaxState | null;
  registrations: PayrollTaxRegistration[];
  states: PayrollTaxStateYear[];
  /** Australian wages for the year, from payslips in every state. */
  australianCents: number;
  people: {
    employeeId: string;
    name: string;
    state: PayrollTaxState | null;
    assigned: boolean;
    wagesCents: number;
  }[];
  /** States with wages where the business is not registered. */
  unregisteredWithWages: PayrollTaxState[];
  returns: PayrollTaxReturnRow[];
};

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthsOf(
  yearStart: string,
): { start: string; end: string; label: string; days: number }[] {
  const startYear = Number(yearStart.slice(0, 4));
  return Array.from({ length: 12 }, (_, index) => {
    const month = ((6 + index) % 12) + 1;
    const year = month >= 7 ? startYear : startYear + 1;
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    return {
      start: `${year}-${mm}-01`,
      end: `${year}-${mm}-${String(days).padStart(2, '0')}`,
      label: `${MONTH[month - 1]} ${year}`,
      days,
    };
  });
}

/** Other wages the person added to one return, by period, to work it out again with them. */
export type OtherWages = {
  state: PayrollTaxState;
  kind: 'monthly' | 'annual';
  periodStart: string;
  cents: number;
};

/**
 * Payroll tax for a financial year in every state the business pays wages or is registered in
 * (ADR-102), from released payslips by payment date. Monthly figures judge the taper and rate on
 * the year's Australian wages estimated from the months so far; the annual reconciliation uses
 * the year's actual wages, less the tax on the monthly returns recorded.
 */
export async function computePayrollTaxYear(
  tx: Tx,
  ctx: TenantContext,
  date: string,
  extra: OtherWages | null = null,
): Promise<PayrollTaxYear> {
  const year = financialYearOf(date);
  const [settings] = (await tx.execute(sql`
    select default_state as "defaultState" from payroll_tax_settings
    where tenant_id = ${ctx.tenantId}`)) as unknown as { defaultState: PayrollTaxState | null }[];
  const defaultState = settings?.defaultState ?? null;
  const registrations = (await tx.execute(sql`
    select id, state, monthly_returns as "monthlyReturns", concession,
           group_deduction::text as "groupDeduction", entered_threshold::text as "enteredThreshold",
           entered_rate::text as "enteredRate"
    from payroll_tax_registrations where tenant_id = ${ctx.tenantId}
    order by state`)) as unknown as PayrollTaxRegistration[];
  const assigned = (await tx.execute(sql`
    select employee_id as "employeeId", state from payroll_tax_people
    where tenant_id = ${ctx.tenantId}`)) as unknown as {
    employeeId: string;
    state: PayrollTaxState;
  }[];
  const stateOf = new Map(assigned.map((row) => [row.employeeId, row.state]));
  const slips = (await tx.execute(sql`
    select employee_id as "employeeId", employee_name as "employeeName",
           payment_date::text as "paymentDate", gross::text as gross,
           super_amount::text as "superAmount", lines
    from payslips
    where tenant_id = ${ctx.tenantId} and status = 'released'
      and payment_date between ${year.start}::date and ${year.end}::date
    order by payment_date`)) as unknown as {
    employeeId: string;
    employeeName: string;
    paymentDate: string;
    gross: string;
    superAmount: string;
    lines: PayslipLine[];
  }[];
  const returns = (await tx.execute(sql`
    select id, state, kind, period_start::text as "periodStart", period_end::text as "periodEnd",
           payslip_wages::text as "payslipWages", other_wages::text as "otherWages",
           australian_wages::text as "australianWages", deduction::text as deduction,
           tax::text as tax, lodged_on::text as "lodgedOn", reference, voided_at as "voidedAt",
           void_reason as "voidReason"
    from payroll_tax_returns
    where tenant_id = ${ctx.tenantId}
      and period_start between ${year.start}::date and ${year.end}::date
    order by period_start, state, created_at`)) as unknown as PayrollTaxReturnRow[];
  const live = returns.filter((row) => !row.voidedAt);

  const months = monthsOf(year.start);
  type Cell = { taxable: number; parental: number; workersComp: number };
  const empty = (): Cell => ({ taxable: 0, parental: 0, workersComp: 0 });
  // [state][month index]
  const cells = new Map<PayrollTaxState | 'none', Cell[]>();
  const people = new Map<string, PayrollTaxYear['people'][number]>();
  for (const slip of slips) {
    const state = stateOf.get(slip.employeeId) ?? defaultState;
    const key = state ?? 'none';
    const index = months.findIndex((month) => slip.paymentDate <= month.end);
    const wages = payslipWages(slip);
    const row = cells.get(key) ?? months.map(empty);
    const cell = row[index]!;
    cell.taxable += wages.taxableCents;
    cell.parental += wages.parentalLeaveCents;
    cell.workersComp += wages.workersCompCents;
    cells.set(key, row);
    const person = people.get(slip.employeeId) ?? {
      employeeId: slip.employeeId,
      name: slip.employeeName,
      state,
      assigned: stateOf.has(slip.employeeId),
      wagesCents: 0,
    };
    person.name = slip.employeeName;
    person.wagesCents += wages.taxableCents;
    people.set(slip.employeeId, person);
  }

  const otherFor = (state: PayrollTaxState, kind: 'monthly' | 'annual', periodStart: string) => {
    if (
      extra &&
      extra.state === state &&
      extra.kind === kind &&
      extra.periodStart === periodStart
    ) {
      return extra.cents;
    }
    const recorded = live.find(
      (row) => row.state === state && row.kind === kind && row.periodStart === periodStart,
    );
    return recorded ? toCents(recorded.otherWages) : 0;
  };

  const ausByMonth = months.map((_, index) =>
    [...cells.values()].reduce((total, row) => total + (row[index]?.taxable ?? 0), 0),
  );
  const australianCents = ausByMonth.reduce((total, value) => total + value, 0);
  const statesShown = PAYROLL_TAX_STATES.filter(
    (state) => cells.has(state) || registrations.some((row) => row.state === state),
  );
  const daysInYear = daysInFinancialYear(year.start);

  const states: PayrollTaxStateYear[] = statesShown.map((state) => {
    const rules = rulesFor(state, year.start);
    const registration = registrations.find((row) => row.state === state) ?? null;
    const row = cells.get(state) ?? months.map(empty);
    const entered =
      registration?.enteredThreshold && registration.enteredRate
        ? {
            thresholdCents: toCents(registration.enteredThreshold),
            basisPoints: Math.round(Number(registration.enteredRate) * 10_000) / 100,
          }
        : null;
    const group = registration?.groupDeduction ? toCents(registration.groupDeduction) : null;
    const compute = (input: {
      stateCents: number;
      australianCents: number;
      australianAnnualCents: number;
      period: { kind: 'year' } | { kind: 'month'; days: number; daysInYear: number };
    }): PayrollTaxResult =>
      rules
        ? payrollTax({
            rules,
            entered,
            concession: registration?.concession ?? false,
            groupDeductionCents:
              group === null
                ? null
                : input.period.kind === 'year'
                  ? group
                  : Math.round((group * input.period.days) / input.period.daysInYear),
            ...input,
          })
        : { status: 'not_computed', reason: 'No payroll tax rules for this financial year yet.' };

    let ausSoFar = 0;
    const monthly: PayrollTaxPeriod[] = months.map((month, index) => {
      const other = otherFor(state, 'monthly', month.start);
      const stateCents = (row[index]?.taxable ?? 0) + other;
      const australian = (ausByMonth[index] ?? 0) + other;
      ausSoFar += australian;
      const estimate = Math.round((ausSoFar * 12) / (index + 1));
      return {
        kind: 'monthly',
        start: month.start,
        end: month.end,
        label: month.label,
        stateCents,
        australianCents: australian,
        parentalLeaveCents: row[index]?.parental ?? 0,
        workersCompCents: row[index]?.workersComp ?? 0,
        australianAnnualCents: estimate,
        annualIsEstimate: true,
        result: compute({
          stateCents,
          australianCents: australian,
          australianAnnualCents: estimate,
          period: { kind: 'month', days: month.days, daysInYear },
        }),
        recorded:
          live.find(
            (r) => r.state === state && r.kind === 'monthly' && r.periodStart === month.start,
          ) ?? null,
      };
    });
    const annualOther = otherFor(state, 'annual', year.start);
    const annualState = row.reduce((total, cell) => total + cell.taxable, 0) + annualOther;
    const annualAustralian = australianCents + annualOther;
    const annual: PayrollTaxPeriod = {
      kind: 'annual',
      start: year.start,
      end: year.end,
      label: `Year ${year.label}`,
      stateCents: annualState,
      australianCents: annualAustralian,
      parentalLeaveCents: row.reduce((total, cell) => total + cell.parental, 0),
      workersCompCents: row.reduce((total, cell) => total + cell.workersComp, 0),
      australianAnnualCents: annualAustralian,
      annualIsEstimate: false,
      result: compute({
        stateCents: annualState,
        australianCents: annualAustralian,
        australianAnnualCents: annualAustralian,
        period: { kind: 'year' },
      }),
      recorded:
        live.find(
          (r) => r.state === state && r.kind === 'annual' && r.periodStart === year.start,
        ) ?? null,
    };
    return {
      state,
      rules,
      registration,
      months: monthly,
      annual,
      recordedMonthlyTaxCents: live
        .filter((r) => r.state === state && r.kind === 'monthly')
        .reduce((total, r) => total + toCents(r.tax), 0),
    };
  });

  return {
    year,
    today: zonedToday(ctx.tenant.timezone),
    defaultState,
    registrations,
    states,
    australianCents,
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unregisteredWithWages: PAYROLL_TAX_STATES.filter(
      (state) => cells.has(state) && !registrations.some((row) => row.state === state),
    ),
    returns,
  };
}

export async function payrollTaxYear(ctx: TenantContext, date: string): Promise<PayrollTaxYear> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, (tx) => computePayrollTaxYear(tx, ctx, date));
}
