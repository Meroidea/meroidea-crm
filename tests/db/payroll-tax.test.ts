import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { payrollTaxYear } from '@/modules/payroll/payroll-tax-queries';
import {
  recordPayrollTaxReturn,
  savePayrollTaxRegistration,
  savePayrollTaxSettings,
  setPayrollTaxPerson,
  voidPayrollTaxReturn,
} from '@/modules/payroll/payroll-tax-service';
import {
  payrollTaxRegistrationSchema,
  recordPayrollTaxReturnSchema,
} from '@/modules/payroll/schemas';
import { releasePayslips } from '@/modules/payroll/service';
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
let sydney: string;
let melbourne: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const leave = (amount: string, stpCode: string) => ({
  title: 'Leave',
  kind: 'leave',
  minutes: null,
  units: null,
  rate: amount,
  multiplier: null,
  amount,
  superable: false,
  clause: null,
  stpCode,
});

async function payRun(
  starts: string,
  paid: string,
  slips: {
    employeeId: string;
    userId: string;
    gross: string;
    superAmount: string;
    lines?: unknown[];
  }[],
) {
  const db = adminDb();
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, ${starts}::date, ${starts}::date + 6) returning id`)) as unknown as {
    id: string;
  }[];
  for (const slip of slips) {
    await db.execute(sql`
      insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
        payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
        super_amount, currency, employment_type, lines)
      values (${tenant}, ${roster!.id}, ${slip.employeeId}, ${slip.userId}, ${starts}::date,
        ${starts}::date + 6, ${paid}::date, 'Person Example', 0, 30, ${slip.gross}::numeric, 0,
        ${slip.gross}::numeric, 12, ${slip.superAmount}::numeric, 'AUD', 'full_time',
        ${JSON.stringify(slip.lines ?? [])}::jsonb)`);
  }
  await releasePayslips(owner, roster!.id);
}

beforeAll(async () => {
  const workspace = await createWorkspace('Tax Alpha', `ptx-a-${stamp}@example.com`);
  const other = await createWorkspace('Tax Beta', `ptx-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const sydneyUser = await addMember(tenant, `ptx-s-${stamp}@example.com`, 'Sid Sydney', 'member');
  const melbourneUser = await addMember(
    tenant,
    `ptx-m-${stamp}@example.com`,
    'Mel Bourne',
    'member',
  );
  users = [workspace.ownerId, sydneyUser, melbourneUser, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(sydneyUser, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);
  const employee = async (userId: string, first: string) => {
    const [row] = (await adminDb().execute(sql`
      insert into employees (tenant_id, first_name, last_name, email, user_id, status)
      values (${tenant}, ${first}, 'Example', ${`${first}-${stamp}@example.com`}, ${userId}, 'active')
      returning id`)) as unknown as { id: string }[];
    return row!.id;
  };
  sydney = await employee(sydneyUser, 'Sid');
  melbourne = await employee(melbourneUser, 'Mel');
  // July: Sydney $200,000 + $24,000 super, $10,000 of it paid parental leave (exempt);
  // Melbourne $100,000 + $12,000 super.
  await payRun('2026-07-06', '2026-07-15', [
    {
      employeeId: sydney,
      userId: sydneyUser,
      gross: '200000.00',
      superAmount: '24000.00',
      lines: [leave('10000.00', 'P')],
    },
    { employeeId: melbourne, userId: melbourneUser, gross: '100000.00', superAmount: '12000.00' },
  ]);
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 3));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(3));
}, 60_000);

describe('wages by state', () => {
  it('counts nobody’s wages in a state until it knows where they work', async () => {
    const year = await payrollTaxYear(owner, '2026-07-01');
    expect(year.states).toEqual([]);
    expect(year.people.every((person) => person.state === null)).toBe(true);
    expect(year.australianCents).toBe(32_600_000);
  });

  it('taxes wages plus super, less paid parental leave, in the state each person works', async () => {
    await savePayrollTaxSettings(owner, { defaultState: 'NSW' });
    await setPayrollTaxPerson(owner, { employeeId: melbourne, state: 'VIC' });
    await savePayrollTaxRegistration(
      owner,
      payrollTaxRegistrationSchema.parse({
        state: 'NSW',
        monthlyReturns: true,
        concession: false,
        groupDeduction: '',
        enteredThreshold: '',
        enteredRate: '',
      }),
    );
    const year = await payrollTaxYear(owner, '2026-07-01');
    const nsw = year.states.find((state) => state.state === 'NSW')!;
    const july = nsw.months[0]!;
    expect(july).toMatchObject({
      stateCents: 21_400_000,
      australianCents: 32_600_000,
      parentalLeaveCents: 1_000_000,
    });
    // NSW's share of the threshold, $1.2 million × 214,000 ÷ 326,000 = $787,730.06, for 31 of
    // 365 days = $66,903.10; tax 5.45% × ($214,000 − $66,903.10) = $8,016.78.
    expect(july.result).toMatchObject({
      status: 'computed',
      deductionCents: 6_690_310,
      taxCents: 801_678,
    });
    // Victoria has wages but no registration here.
    expect(year.unregisteredWithWages).toEqual(['VIC']);
  });

  it('asks for the figures in a state Meroidea has none confirmed for', async () => {
    await expectCode(
      () =>
        savePayrollTaxRegistration(
          owner,
          payrollTaxRegistrationSchema.parse({
            state: 'TAS',
            monthlyReturns: true,
            concession: false,
            groupDeduction: '',
            enteredThreshold: '',
            enteredRate: '',
          }),
        ),
      'VALIDATION',
    );
  });
});

describe('returns', () => {
  const july = (expectedTax: string, otherWages = '') =>
    recordPayrollTaxReturnSchema.parse({
      state: 'NSW',
      kind: 'monthly',
      periodStart: '2026-07-01',
      otherWages,
      expectedTax,
      lodgedOn: '2026-08-06',
      reference: 'PT-0726',
      note: '',
    });

  it('records a return worked out again on the server, with other wages added', async () => {
    await expectCode(() => recordPayrollTaxReturn(owner, july('8016.78', '5000')), 'CONFLICT');
    // $5,000 of fringe benefits: NSW $219,000 of $331,000 Australian wages.
    const year = await payrollTaxYear(owner, '2026-07-01');
    expect(year.states[0]?.months[0]?.recorded).toBeNull();
    const { id } = await recordPayrollTaxReturn(owner, july('8260.45', '5000'));
    const after = await payrollTaxYear(owner, '2026-07-01');
    const recorded = after.states.find((s) => s.state === 'NSW')!.months[0]!.recorded!;
    expect(recorded).toMatchObject({
      id,
      payslipWages: '214000.00',
      otherWages: '5000.00',
      tax: '8260.45',
    });
    expect(after.states.find((s) => s.state === 'NSW')!.recordedMonthlyTaxCents).toBe(826_045);
    await expectCode(() => recordPayrollTaxReturn(owner, july('8260.45', '5000')), 'CONFLICT');
  });

  it('voids a return, keeping the record, so it can be recorded again', async () => {
    const year = await payrollTaxYear(owner, '2026-07-01');
    const recorded = year.states.find((s) => s.state === 'NSW')!.months[0]!.recorded!;
    await voidPayrollTaxReturn(owner, { id: recorded.id, reason: 'Fringe benefits were wrong' });
    const after = await payrollTaxYear(owner, '2026-07-01');
    expect(after.states.find((s) => s.state === 'NSW')!.months[0]!.recorded).toBeNull();
    expect(after.returns.filter((row) => row.voidedAt)).toHaveLength(1);
    await recordPayrollTaxReturn(owner, july('8016.78'));
    // A lodged return cannot be edited by a session.
    await expect(
      withRls(owner, (tx) =>
        tx.execute(sql`update payroll_tax_returns set tax = 1 where tenant_id = ${tenant}`),
      ),
    ).rejects.toThrow();
  });
});

describe('who sees payroll tax', () => {
  it('is for whoever runs payroll, and shows another business nothing', async () => {
    await expectCode(() => payrollTaxYear(member, '2026-07-01'), 'FORBIDDEN');
    const seen = (await withRls(member, (tx) =>
      tx.execute(sql`select count(*)::int as n from payroll_tax_returns`),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
    const theirs = await payrollTaxYear(outsider, '2026-07-01');
    expect(theirs.people).toEqual([]);
    expect(theirs.returns).toEqual([]);
  });
});
