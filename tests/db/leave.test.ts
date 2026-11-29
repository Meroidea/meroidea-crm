import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import {
  adjustLeave,
  leaveLiability,
  myLeaveBalances,
  recordLeaveForPayslips,
  saveLeaveSettings,
} from '@/modules/payroll/leave-service';
import { adjustLeaveSchema, leaveSettingsSchema } from '@/modules/payroll/schemas';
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
let casualMember: TenantContext;
let outsider: TenantContext;
let fullTimeId: string;
let casualId: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const ordinary = (minutes: number) => ({
  title: 'Ordinary hours',
  kind: 'ordinary',
  minutes,
  units: null,
  rate: '30.00',
  multiplier: '1.00',
  amount: ((minutes / 60) * 30).toFixed(2),
  superable: true,
  clause: null,
});

async function payRun(
  starts: string,
  ends: string,
  paid: string,
  slips: { employeeId: string; userId: string; type: string; lines: unknown[]; gross: string }[],
) {
  const db = adminDb();
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on) values (${tenant}, ${starts}::date, ${ends}::date)
    returning id`)) as unknown as { id: string }[];
  for (const slip of slips) {
    await db.execute(sql`
      insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
        payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
        super_amount, currency, employment_type, lines)
      values (${tenant}, ${roster!.id}, ${slip.employeeId}, ${slip.userId}, ${starts}::date, ${ends}::date,
        ${paid}::date, 'Someone', 0, 30, ${slip.gross}::numeric, 0, ${slip.gross}::numeric, 12, 0, 'AUD',
        ${slip.type}, ${JSON.stringify(slip.lines)}::jsonb)`);
  }
  return roster!.id;
}

beforeAll(async () => {
  const workspace = await createWorkspace('Leave Alpha', `leave-a-${stamp}@example.com`);
  const other = await createWorkspace('Leave Beta', `leave-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const memberId = await addMember(
    tenant,
    `leave-ft-${stamp}@example.com`,
    'Fay Fulltime',
    'member',
  );
  const casualUserId = await addMember(
    tenant,
    `leave-c-${stamp}@example.com`,
    'Cas Casual',
    'member',
  );
  users = [workspace.ownerId, memberId, casualUserId, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(memberId, tenant);
  casualMember = await contextFor(casualUserId, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);
  const db = adminDb();
  const employee = async (userId: string, first: string, type: string) => {
    const [row] = (await db.execute(sql`
      insert into employees (tenant_id, first_name, last_name, email, user_id, status)
      values (${tenant}, ${first}, 'Example', ${`${first}-${stamp}@example.com`}, ${userId}, 'active')
      returning id`)) as unknown as { id: string }[];
    await db.execute(sql`
      insert into employment_contracts (tenant_id, employee_id, employment_type, position_title,
        start_date, hours_per_week, pay_basis, pay_rate, currency, status, body, sent_at,
        accepted_at, accepted_name)
      values (${tenant}, ${row!.id}, ${type}, 'Cook', '2016-07-01', 38, 'hourly', 30, 'AUD', 'accepted',
        'Synthetic contract wording.', now(), now(), ${first})`);
    return row!.id;
  };
  fullTimeId = await employee(memberId, 'Fay', 'full_time');
  casualId = await employee(casualUserId, 'Cas', 'casual');
  await saveLeaveSettings(
    owner,
    leaveSettingsSchema.parse({
      annualLeaveWeeks: 4,
      longServiceState: 'NSW',
      leaveLoadingPercent: '17.5',
    }),
  );
  const rosterId = await payRun('2026-11-02', '2026-11-08', '2026-11-11', [
    {
      employeeId: fullTimeId,
      userId: memberId,
      type: 'full_time',
      lines: [ordinary(38 * 60)],
      gross: '1140.00',
    },
    {
      employeeId: casualId,
      userId: casualUserId,
      type: 'casual',
      lines: [ordinary(10 * 60)],
      gross: '300.00',
    },
  ]);
  await releasePayslips(owner, rosterId);
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 3));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(3));
}, 60_000);

describe('leave accrues when payslips are released', () => {
  it('gives a full-time week its annual, personal and long service leave, and a casual long service leave only', async () => {
    const liability = await leaveLiability(owner, '2026-11-30');
    const fay = liability.rows.find((row) => row.employeeId === fullTimeId);
    expect(fay?.balances).toEqual({ annual: '2.9231', personal: '1.4615', long_service: '0.6333' });
    const cas = liability.rows.find((row) => row.employeeId === casualId);
    // 10 hours / 60.
    expect(cas?.balances).toEqual({ annual: '0.0000', personal: '0.0000', long_service: '0.1667' });
  });

  it('never records the same payslip twice', async () => {
    const [payslip] = (await adminDb().execute(sql`
      select id from payslips where tenant_id = ${tenant} and employee_id = ${fullTimeId}`)) as unknown as {
      id: string;
    }[];
    expect(await withRls(owner, (tx) => recordLeaveForPayslips(tx, owner, [payslip!.id]))).toBe(0);
  });

  it('takes leave out of its balance when a payslip pays it', async () => {
    const rosterId = await payRun('2026-11-09', '2026-11-15', '2026-11-18', [
      {
        employeeId: fullTimeId,
        userId: member.userId,
        type: 'full_time',
        lines: [
          ordinary(30.4 * 60),
          {
            ...ordinary(7.6 * 60),
            title: 'Annual leave',
            kind: 'leave',
            stpCode: 'O',
            leaveKind: 'annual',
            manual: true,
          },
        ],
        gross: '1140.00',
      },
    ]);
    await releasePayslips(owner, rosterId);
    const fay = (await leaveLiability(owner, '2026-11-30')).rows.find(
      (row) => row.employeeId === fullTimeId,
    );
    // Another 38 ordinary hours (leave taken counts) accrue 2.9231, and 7.6 are taken.
    expect(fay?.balances.annual).toBe('-1.7538');
  });
});

describe('opening balances and corrections', () => {
  it('need a reason, and are for whoever runs payroll', async () => {
    expect(
      adjustLeaveSchema.safeParse({
        employeeId: fullTimeId,
        leaveKind: 'annual',
        hours: '76',
        reason: 'opening',
        effectiveDate: '2026-11-01',
        note: '',
      }).success,
    ).toBe(false);
    const input = adjustLeaveSchema.parse({
      employeeId: fullTimeId,
      leaveKind: 'annual',
      hours: '76',
      reason: 'opening',
      effectiveDate: '2026-11-01',
      note: 'Balance brought over from the old payroll system',
    });
    await expectCode(() => adjustLeave(member, input), 'FORBIDDEN');
    await adjustLeave(owner, input);
    const fay = (await leaveLiability(owner, '2026-11-30')).rows.find(
      (row) => row.employeeId === fullTimeId,
    );
    expect(fay?.balances.annual).toBe('74.2462');
  });
});

describe('the leave liability', () => {
  it('values annual leave with loading and long service leave at the ordinary rate', async () => {
    const liability = await leaveLiability(owner, '2026-11-30');
    const fay = liability.rows.find((row) => row.employeeId === fullTimeId)!;
    // 74.2462 h × $30.00 × 1.175 = $2,617.18. Long service: two weeks of 0.6333 (each payslip's
    // accrual is rounded to the ten-thousandth) = 1.2666 h × $30 = $38.00.
    expect(fay.values.annual).toBe('2617.18');
    expect(fay.balances.long_service).toBe('1.2666');
    expect(fay.values.longService).toBe('38.00');
    // Ten years from 1 July 2016 had passed by 30 November 2026: entitled under the NSW Act.
    expect(fay.yearsOfService).toBe(10);
    expect(fay.longServiceStatus).toBe('entitled');
  });
});

describe('who sees leave', () => {
  it('lets each person see only their own balances', async () => {
    expect((await myLeaveBalances(member))?.annual).toBe('74.2462');
    expect((await myLeaveBalances(casualMember))?.annual).toBe('0.0000');
    const seen = (await withRls(casualMember, (tx) =>
      tx.execute(
        sql`select count(*)::int as n from leave_transactions where employee_id = ${fullTimeId}`,
      ),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
  });

  it('shows another business nothing, and members cannot read the liability', async () => {
    expect((await leaveLiability(outsider, '2026-11-30')).rows).toEqual([]);
    await expectCode(() => leaveLiability(member, '2026-11-30'), 'FORBIDDEN');
  });
});
