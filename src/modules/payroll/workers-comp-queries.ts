import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import type { PayslipLine } from './lines';
import type { PayrollTaxState } from './payroll-tax';
import {
  addBreakdowns,
  addPayslipWages,
  declaredCents,
  emptyBreakdown,
  policyPeriods,
  premiumEstimateCents,
  schemeFor,
  type SchemeDefinition,
  type WageBreakdown,
  type WagePart,
} from './workers-comp';

export type WorkersCompPolicy = {
  id: string;
  state: PayrollTaxState;
  insurer: string | null;
  policyNumber: string | null;
  periodStartMonth: number;
  rate: string | null;
  includedParts: WagePart[];
};

export type WorkersCompDeclarationRow = {
  id: string;
  state: PayrollTaxState;
  periodStart: string;
  periodEnd: string;
  actualWages: string;
  otherWages: string;
  estimatedWages: string;
  includedParts: WagePart[];
  declaredOn: string;
  reference: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
};

export type WorkersCompPeriod = {
  start: string;
  end: string;
  ended: boolean;
  breakdown: WageBreakdown;
  people: { employeeId: string; name: string; breakdown: WageBreakdown; declaredCents: number }[];
  /** By the policy's definition, from payslips (before any other wages are added). */
  declaredCents: number;
  premiumEstimateCents: number | null;
  recorded: WorkersCompDeclarationRow | null;
};

export type WorkersCompOverview = {
  today: string;
  policies: { policy: WorkersCompPolicy; scheme: SchemeDefinition; periods: WorkersCompPeriod[] }[];
  declarations: WorkersCompDeclarationRow[];
  /** People paid with no state, so in no policy. */
  unplaced: string[];
};

const rateBasisPoints = (rate: string | null) =>
  rate === null ? null : Math.round(Number(rate) * 100);

/** Wages for each policy's recent policy years, by its wage definition (ADR-105). */
export async function computeWorkersComp(
  tx: Tx,
  ctx: TenantContext,
  extra: { state: string; periodStart: string } | null = null,
): Promise<WorkersCompOverview> {
  const today = zonedToday(ctx.tenant.timezone);
  const policies = (await tx.execute(sql`
    select id, state, insurer, policy_number as "policyNumber",
           period_start_month as "periodStartMonth", rate::text as rate,
           included_parts as "includedParts"
    from workers_comp_policies where tenant_id = ${ctx.tenantId}
    order by state`)) as unknown as WorkersCompPolicy[];
  const declarations = (await tx.execute(sql`
    select id, state, period_start::text as "periodStart", period_end::text as "periodEnd",
           actual_wages::text as "actualWages", other_wages::text as "otherWages",
           estimated_wages::text as "estimatedWages", included_parts as "includedParts",
           declared_on::text as "declaredOn", reference, voided_at as "voidedAt",
           void_reason as "voidReason"
    from workers_comp_declarations where tenant_id = ${ctx.tenantId}
    order by period_start desc, state`)) as unknown as WorkersCompDeclarationRow[];
  const [settings] = (await tx.execute(sql`
    select default_state as "defaultState" from payroll_tax_settings
    where tenant_id = ${ctx.tenantId}`)) as unknown as { defaultState: PayrollTaxState | null }[];
  const placed = (await tx.execute(sql`
    select employee_id as "employeeId", state from payroll_tax_people
    where tenant_id = ${ctx.tenantId}`)) as unknown as {
    employeeId: string;
    state: PayrollTaxState;
  }[];
  const stateOf = new Map(placed.map((row) => [row.employeeId, row.state]));
  const defaultState = settings?.defaultState ?? null;

  const windows = policies.flatMap((policy) => policyPeriods(policy.periodStartMonth, today));
  const from = windows.reduce((min, w) => (w.start < min ? w.start : min), today);
  const slips = (await tx.execute(sql`
    select employee_id as "employeeId", employee_name as "employeeName",
           payment_date::text as "paymentDate", gross::text as gross,
           super_amount::text as "superAmount", lines
    from payslips
    where tenant_id = ${ctx.tenantId} and status = 'released'
      and payment_date >= ${from}::date
    order by payment_date`)) as unknown as {
    employeeId: string;
    employeeName: string;
    paymentDate: string;
    gross: string;
    superAmount: string;
    lines: PayslipLine[];
  }[];
  const unplaced = new Set<string>();
  for (const slip of slips) {
    if (!(stateOf.get(slip.employeeId) ?? defaultState)) unplaced.add(slip.employeeName);
  }

  return {
    today,
    declarations,
    unplaced: [...unplaced].sort(),
    policies: policies.map((policy) => {
      const included = new Set(policy.includedParts);
      const periods = policyPeriods(policy.periodStartMonth, today).map((window) => {
        const people = new Map<string, WorkersCompPeriod['people'][number]>();
        for (const slip of slips) {
          if (slip.paymentDate < window.start || slip.paymentDate > window.end) continue;
          if ((stateOf.get(slip.employeeId) ?? defaultState) !== policy.state) continue;
          const person = people.get(slip.employeeId) ?? {
            employeeId: slip.employeeId,
            name: slip.employeeName,
            breakdown: emptyBreakdown(),
            declaredCents: 0,
          };
          person.name = slip.employeeName;
          addPayslipWages(person.breakdown, slip);
          people.set(slip.employeeId, person);
        }
        const breakdown = emptyBreakdown();
        for (const person of people.values()) {
          person.declaredCents = declaredCents(person.breakdown, included);
          addBreakdowns(breakdown, person.breakdown);
        }
        const declared = declaredCents(breakdown, included);
        const rate = rateBasisPoints(policy.rate);
        const recorded =
          extra && extra.state === policy.state && extra.periodStart === window.start
            ? null
            : (declarations.find(
                (row) =>
                  !row.voidedAt && row.state === policy.state && row.periodStart === window.start,
              ) ?? null);
        return {
          start: window.start,
          end: window.end,
          ended: window.end < today,
          breakdown,
          people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
          declaredCents: declared,
          premiumEstimateCents: rate === null ? null : premiumEstimateCents(declared, rate),
          recorded,
        };
      });
      return { policy, scheme: schemeFor(policy.state), periods };
    }),
  };
}

export async function workersCompOverview(ctx: TenantContext): Promise<WorkersCompOverview> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, (tx) => computeWorkersComp(tx, ctx));
}
