import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { updatePayItems } from '@/modules/payroll/items';
import { stpExportSchema, updatePayItemsSchema } from '@/modules/payroll/schemas';
import { recordStpExport, releasePayslips } from '@/modules/payroll/service';
import { reconciles, stpYearReport } from '@/modules/payroll/stp-queries';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let tenant: string;
let otherTenant: string;
let users: string[];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let readyId: string;
let incompleteId: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const ordinary = {
  title: 'Ordinary hours',
  kind: 'ordinary',
  minutes: 1200,
  units: null,
  rate: '30.00',
  multiplier: '1.00',
  amount: '600.00',
  superable: true,
  clause: null,
};

async function payslip(
  rosterId: string,
  employeeId: string,
  userId: string,
  paid: string,
  name: string,
): Promise<string> {
  const [row] = (await adminDb().execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, currency, employment_type, lines)
    values (${tenant}, ${rosterId}, ${employeeId}, ${userId}, ${paid}::date - 13, ${paid}::date - 1,
      ${paid}::date, ${name}, 1200, 30, 600, 0, 600, 12, 72, 'AUD', 'part_time',
      ${JSON.stringify([ordinary])}::jsonb)
    returning id`)) as unknown as { id: string }[];
  return row!.id;
}

async function roster(starts: string, ends: string): Promise<string> {
  const [row] = (await adminDb().execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, ${starts}::date, ${ends}::date) returning id`)) as unknown as {
    id: string;
  }[];
  return row!.id;
}

beforeAll(async () => {
  const workspace = await createWorkspace('STP Alpha', `stp-a-${stamp}@example.com`);
  const other = await createWorkspace('STP Beta', `stp-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const db = adminDb();
  // The ATO's published example ABN: synthetic, and it passes the check digit test.
  await db.execute(sql`update tenants set business_number = '51 824 753 556' where id = ${tenant}`);
  const readyUser = await addMember(tenant, `stp-r-${stamp}@example.com`, 'Rae Ready', 'member');
  const incompleteUser = await addMember(
    tenant,
    `stp-i-${stamp}@example.com`,
    'Ian Incomplete',
    'member',
  );
  users = [workspace.ownerId, readyUser, incompleteUser, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(readyUser, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);

  const employee = async (userId: string, first: string, complete: boolean) => {
    const [row] = (await db.execute(sql`
      insert into employees (tenant_id, first_name, last_name, email, user_id, status,
        date_of_birth, address_line1, address_suburb, address_state, address_postcode)
      values (${tenant}, ${first}, 'Example', ${`${first}-${stamp}@example.com`}, ${userId}, 'active',
        ${complete ? '1990-03-04' : null}, '1 Example Street', 'Sydney', 'NSW', '2000')
      returning id`)) as unknown as { id: string }[];
    await db.execute(sql`
      insert into employment_contracts (tenant_id, employee_id, employment_type, position_title,
        start_date, hours_per_week, pay_basis, pay_rate, currency, status, body, sent_at,
        accepted_at, accepted_name)
      values (${tenant}, ${row!.id}, 'part_time', 'Cook', '2025-01-06', 20, 'hourly', 30, 'AUD',
        'accepted', 'Synthetic contract wording.', now(), now(), ${first})`);
    if (complete) {
      await db.execute(sql`
        insert into employee_payroll_details (tenant_id, employee_id, tax_file_number_ciphertext,
          tax_resident, claims_tax_free_threshold, has_study_loan)
        values (${tenant}, ${row!.id}, 'sealed', true, true, false)`);
    }
    return row!.id;
  };
  readyId = await employee(readyUser, 'Rae', true);
  incompleteId = await employee(incompleteUser, 'Ian', false);

  // Last financial year: must not count in 2026–27.
  const june = await roster('2026-06-08', '2026-06-21');
  await payslip(june, readyId, readyUser, '2026-06-24', 'Rae Example');
  await releasePayslips(owner, june);

  const november = await roster('2026-11-09', '2026-11-22');
  const raeSlip = await payslip(november, readyId, readyUser, '2026-11-25', 'Rae Example');
  await payslip(november, incompleteId, incompleteUser, '2026-11-25', 'Ian Example');
  await updatePayItems(
    owner,
    updatePayItemsSchema.parse({
      id: raeSlip,
      items: [
        {
          kind: 'leave',
          stpCode: 'O',
          leaveKind: 'annual',
          title: 'Annual leave',
          hours: '7.6',
          rate: '30.00',
        },
        { kind: 'bonus', title: 'Christmas bonus', amount: '100.00' },
        { kind: 'allowance', stpCode: 'LD', title: 'Laundry', amount: '10.00' },
        { kind: 'salary_sacrifice', stpCode: 'S', title: 'Extra super', amount: '50.00' },
        { kind: 'deduction', stpCode: 'F', title: 'Union fees', amount: '20.00' },
      ],
    }),
  );
  await releasePayslips(owner, november);

  // A draft dated in the year: left out, and said so.
  const december = await roster('2026-11-23', '2026-12-06');
  await payslip(december, incompleteId, incompleteUser, '2026-12-09', 'Ian Example');
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 3));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(3));
}, 60_000);

describe('the STP year report', () => {
  it('breaks each person’s released pay down by STP Phase 2 category for the financial year', async () => {
    const report = await stpYearReport(owner, '2026-11-29');
    expect(report.year).toEqual({ start: '2026-07-01', end: '2027-06-30', label: '2026–27' });
    expect(report.finalisationDue).toBe('2027-07-14');
    expect(report.payer).toMatchObject({ abn: '51824753556', abnValid: true });
    expect(report.unreleased).toBe(1);

    const rae = report.payees.find((payee) => payee.employeeId === readyId)!;
    expect(rae.payslips).toBe(1);
    expect(rae.ytd.grossCents).toBe(60_000);
    expect(rae.ytd.paidLeaveCents).toEqual({ O: 22_800 });
    expect(rae.ytd.bonusesCents).toBe(10_000);
    expect(rae.ytd.allowanceCents).toEqual({ LD: 1_000 });
    expect(rae.ytd.salarySacrificeCents).toEqual({ S: 5_000, O: 0 });
    expect(rae.ytd.deductionCents).toEqual({ F: 2_000 });
    expect(rae.ytd.rescCents).toBe(5_000);
    // 600 + 228 + 100: the laundry allowance is not qualifying earnings; the 50 sacrificed to
    // super stays in. Super Guarantee is 12% of it.
    expect(rae.ytd.qualifyingEarningsCents).toBe(92_800);
    expect(rae.ytd.superGuaranteeCents).toBe(11_136);
    expect(rae.payslipGrossCents).toBe(93_800);
    expect(reconciles(rae)).toBe(true);

    const [tax] = (await adminDb().execute(sql`
      select (tax_withheld * 100)::int as cents from payslips
      where tenant_id = ${tenant} and employee_id = ${readyId} and payment_date = '2026-11-25'`)) as unknown as {
      cents: number;
    }[];
    expect(rae.ytd.paygWithheldCents).toBe(tax!.cents);

    expect(report.events).toHaveLength(1);
    expect(report.events[0]).toMatchObject({
      paymentDate: '2026-11-25',
      payees: 2,
      grossCents: 153_800,
      salarySacrificeCents: 5_000,
    });
  });

  it('keeps each financial year apart', async () => {
    const last = await stpYearReport(owner, '2026-06-30');
    expect(last.year.label).toBe('2025–26');
    expect(last.payees.map((payee) => payee.employeeId)).toEqual([readyId]);
    expect(last.payees[0]!.ytd.grossCents).toBe(60_000);
  });

  it('says what each payee still needs before they can be reported', async () => {
    const report = await stpYearReport(owner, '2026-11-29');
    expect(report.canSeeStaff).toBe(true);
    const rae = report.payees.find((payee) => payee.employeeId === readyId)!;
    expect(rae.status).toMatchObject({ basis: 'P', taxTreatment: 'RTXXXX', missing: [] });
    const ian = report.payees.find((payee) => payee.employeeId === incompleteId)!;
    expect(ian.status?.missing).toEqual(['Date of birth', 'Tax file number declaration']);
  });
});

describe('who sees it', () => {
  it('is for whoever runs payroll, and shows another business nothing', async () => {
    await expectCode(() => stpYearReport(member, '2026-11-29'), 'FORBIDDEN');
    const theirs = await stpYearReport(outsider, '2026-11-29');
    expect(theirs.payees).toEqual([]);
    expect(theirs.unreleased).toBe(0);
  });

  it('records every export before the file is made', async () => {
    const input = stpExportSchema.parse({ yearStart: '2026-07-01', kind: 'payees' });
    await expectCode(() => recordStpExport(member, input), 'FORBIDDEN');
    await recordStpExport(owner, input);
    const rows = (await adminDb().execute(sql`
      select action, context from audit_logs
      where tenant_id = ${tenant} and entity_type = 'stp_report'`)) as unknown as {
      action: string;
      context: { yearStart: string; kind: string };
    }[];
    expect(rows).toEqual([
      { action: 'export', context: { yearStart: '2026-07-01', kind: 'payees' } },
    ]);
    expect(stpExportSchema.safeParse({ yearStart: '2026-08-01', kind: 'payees' }).success).toBe(
      false,
    );
  });
});
