import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { savePayrollTaxSettings } from '@/modules/payroll/payroll-tax-service';
import { recordWorkersCompSchema, workersCompPolicySchema } from '@/modules/payroll/schemas';
import { releasePayslips } from '@/modules/payroll/service';
import { schemeFor } from '@/modules/payroll/workers-comp';
import { workersCompOverview } from '@/modules/payroll/workers-comp-queries';
import {
  recordWorkersCompDeclaration,
  saveWorkersCompPolicy,
  voidWorkersCompDeclaration,
} from '@/modules/payroll/workers-comp-service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let tenant: string;
let otherTenant: string;
let users: string[];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const line = (kind: string, amount: string, stpCode?: string) => ({
  title: kind,
  kind,
  minutes: null,
  units: null,
  rate: amount,
  multiplier: null,
  amount,
  superable: true,
  clause: null,
  ...(stpCode ? { stpCode } : {}),
});

beforeAll(async () => {
  const workspace = await createWorkspace('WC Alpha', `wc-a-${stamp}@example.com`);
  const other = await createWorkspace('WC Beta', `wc-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const memberId = await addMember(tenant, `wc-m-${stamp}@example.com`, 'Wen Worker', 'member');
  users = [workspace.ownerId, memberId, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(memberId, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);
  const db = adminDb();
  const [employee] = (await db.execute(sql`
    insert into employees (tenant_id, first_name, last_name, email, user_id, status)
    values (${tenant}, 'Wen', 'Worker', ${`wen-${stamp}@example.com`}, ${memberId}, 'active')
    returning id`)) as unknown as { id: string }[];
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, '2026-03-02', '2026-03-08') returning id`)) as unknown as { id: string }[];
  // In the 2025–26 policy year: $1,000 ordinary, $200 overtime, $100 workers' compensation and
  // $50 paid parental leave, with $120 super.
  await db.execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, currency, employment_type, lines)
    values (${tenant}, ${roster!.id}, ${employee!.id}, ${memberId}, '2026-03-02', '2026-03-08',
      '2026-03-11', 'Wen Worker', 0, 30, 1350, 0, 1350, 12, 120, 'AUD', 'full_time',
      ${JSON.stringify([
        line('ordinary', '1000.00'),
        line('overtime', '200.00'),
        line('leave', '100.00', 'W'),
        line('leave', '50.00', 'P'),
      ])}::jsonb)`);
  await releasePayslips(owner, roster!.id);
  await savePayrollTaxSettings(owner, { defaultState: 'NSW' });
  await saveWorkersCompPolicy(
    owner,
    workersCompPolicySchema.parse({
      state: 'NSW',
      insurer: 'icare',
      policyNumber: 'WC-123',
      periodStartMonth: 7,
      rate: '1.5',
      includedParts: schemeFor('NSW').included,
    }),
  );
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 2));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(2));
}, 60_000);

const declare = (fields: Record<string, unknown> = {}) =>
  recordWorkersCompSchema.parse({
    state: 'NSW',
    periodStart: '2025-07-01',
    otherWages: '300',
    estimatedWages: '1500',
    expectedPayslipWages: '1320.00',
    declaredOn: '2026-08-15',
    reference: 'DEC-1',
    checked: true,
    ...fields,
  });

describe('wage declarations', () => {
  it('counts the parts of pay the definition includes, for each policy year', async () => {
    const overview = await workersCompOverview(owner);
    const nsw = overview.policies.find((row) => row.policy.state === 'NSW')!;
    const year = nsw.periods.find((period) => period.start === '2025-07-01')!;
    expect(year.ended).toBe(true);
    expect(year.breakdown).toMatchObject({
      ordinary: 100_000,
      overtime: 20_000,
      workersComp: 10_000,
      parentalLeave: 5_000,
      superGuarantee: 12_000,
    });
    // icare counts wages, overtime and super, not compensation payments; parental leave unticked.
    expect(year.declaredCents).toBe(132_000);
    expect(year.premiumEstimateCents).toBe(1_980);
  });

  it('records a declaration with other wages added, only for an ended policy year', async () => {
    expect(recordWorkersCompSchema.safeParse({ ...declare(), checked: false }).success).toBe(false);
    await expectCode(
      () =>
        recordWorkersCompDeclaration(
          owner,
          declare({ periodStart: '2026-07-01', expectedPayslipWages: '0.00' }),
        ),
      'CONFLICT',
    );
    await expectCode(
      () => recordWorkersCompDeclaration(owner, declare({ expectedPayslipWages: '1.00' })),
      'CONFLICT',
    );
    const { id } = await recordWorkersCompDeclaration(owner, declare());
    const overview = await workersCompOverview(owner);
    const recorded = overview.policies[0]!.periods.find((p) => p.start === '2025-07-01')!.recorded!;
    expect(recorded).toMatchObject({ id, actualWages: '1620.00', estimatedWages: '1500.00' });
    await voidWorkersCompDeclaration(owner, { id, reason: 'Wrong contractor figure' });
    const after = await workersCompOverview(owner);
    expect(after.policies[0]!.periods.find((p) => p.start === '2025-07-01')!.recorded).toBeNull();
    await expect(
      withRls(owner, (tx) =>
        tx.execute(
          sql`update workers_comp_declarations set actual_wages = 1 where tenant_id = ${tenant}`,
        ),
      ),
    ).rejects.toThrow();
  });
});

describe('who sees it', () => {
  it('is for whoever runs payroll, and shows another business nothing', async () => {
    await expectCode(() => workersCompOverview(member), 'FORBIDDEN');
    const seen = (await withRls(member, (tx) =>
      tx.execute(sql`select count(*)::int as n from workers_comp_policies`),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
    expect((await workersCompOverview(outsider)).policies).toEqual([]);
  });
});
