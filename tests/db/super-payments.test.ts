import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { listBankOptions } from '@/modules/books/queries';
import { setupBooksSchema } from '@/modules/books/schemas';
import { setupBooks } from '@/modules/books/service';
import {
  markSuperReceivedSchema,
  recordSuperPaymentSchema,
  voidSuperPaymentSchema,
} from '@/modules/payroll/schemas';
import { releasePayslips } from '@/modules/payroll/service';
import { superOverview } from '@/modules/payroll/super-queries';
import {
  markSuperReceived,
  recordSuperPayment,
  voidSuperPayment,
} from '@/modules/payroll/super-service';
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
let newSlip: string;
let oldSlip: string;
let draftSlip: string;
let bank: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const lines = [
  {
    title: 'Ordinary hours',
    kind: 'ordinary',
    minutes: 2000,
    units: null,
    rate: '30.00',
    multiplier: '1.00',
    amount: '1000.00',
    superable: true,
    clause: null,
  },
  {
    title: 'Extra super',
    kind: 'salary_sacrifice',
    minutes: null,
    units: null,
    rate: '50.00',
    multiplier: null,
    amount: '50.00',
    superable: false,
    clause: null,
    stpCode: 'S',
  },
];

async function payslip(
  rosterId: string,
  employeeId: string,
  userId: string,
  start: string,
  end: string,
  paid: string,
): Promise<string> {
  const [row] = (await adminDb().execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, salary_sacrifice_super, currency, employment_type, lines)
    values (${tenant}, ${rosterId}, ${employeeId}, ${userId}, ${start}::date, ${end}::date,
      ${paid}::date, 'Someone Example', 2000, 30, 1000, 0, 950, 12, 120, 50, 'AUD', 'part_time',
      ${JSON.stringify(lines)}::jsonb)
    returning id`)) as unknown as { id: string }[];
  return row!.id;
}

async function superPayableCents(): Promise<number> {
  const [row] = (await adminDb().execute(sql`
    select coalesce(sum(l.credit - l.debit), 0) * 100 as cents
    from ledger_lines l join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
    where l.tenant_id = ${tenant} and a.system_key = 'super_payable'`)) as unknown as {
    cents: string;
  }[];
  return Number(row!.cents);
}

beforeAll(async () => {
  const workspace = await createWorkspace('Super Alpha', `sup-a-${stamp}@example.com`);
  const other = await createWorkspace('Super Beta', `sup-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const newUser = await addMember(tenant, `sup-n-${stamp}@example.com`, 'Nia New', 'member');
  const oldUser = await addMember(tenant, `sup-o-${stamp}@example.com`, 'Oli Old', 'member');
  users = [workspace.ownerId, newUser, oldUser, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(newUser, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);
  await setupBooks(
    owner,
    setupBooksSchema.parse({ country: 'AU', startDate: '2026-07-01', financialYearStartMonth: 7 }),
  );
  bank = (await listBankOptions(owner))![0]!.id;

  const db = adminDb();
  const employee = async (userId: string, first: string, started: string) => {
    const [row] = (await db.execute(sql`
      insert into employees (tenant_id, first_name, last_name, email, user_id, status)
      values (${tenant}, ${first}, 'Example', ${`${first}-${stamp}@example.com`}, ${userId}, 'active')
      returning id`)) as unknown as { id: string }[];
    await db.execute(sql`
      insert into employment_contracts (tenant_id, employee_id, employment_type, position_title,
        start_date, hours_per_week, pay_basis, pay_rate, currency, status, body, sent_at,
        accepted_at, accepted_name)
      values (${tenant}, ${row!.id}, 'part_time', 'Cook', ${started}::date, 20, 'hourly', 30, 'AUD',
        'accepted', 'Synthetic contract wording.', now(), now(), ${first})`);
    return row!.id;
  };
  // Nia started inside her first pay period; Oli was brought over from another payroll system.
  const nia = await employee(newUser, 'Nia', '2026-11-03');
  const oli = await employee(oldUser, 'Oli', '2024-02-01');
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, '2026-11-02', '2026-11-08') returning id`)) as unknown as { id: string }[];
  newSlip = await payslip(roster!.id, nia, newUser, '2026-11-02', '2026-11-08', '2026-11-11');
  oldSlip = await payslip(roster!.id, oli, oldUser, '2026-11-02', '2026-11-08', '2026-11-11');
  await releasePayslips(owner, roster!.id);
  const [later] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, '2026-11-09', '2026-11-15') returning id`)) as unknown as { id: string }[];
  draftSlip = await payslip(later!.id, oli, oldUser, '2026-11-09', '2026-11-15', '2026-11-18');
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 3));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(3));
}, 60_000);

const pay = (overrides: Partial<Parameters<typeof recordSuperPaymentSchema.parse>[0]> = {}) =>
  recordSuperPaymentSchema.parse({
    sentOn: '2026-11-25',
    receivedOn: null,
    method: 'clearing_house',
    reference: 'CH-1001',
    note: '',
    items: [{ payslipId: oldSlip, amount: '170.00' }],
    bankAccountId: null,
    ...overrides,
  });

describe('when each payday’s super is due', () => {
  it('owes the Super Guarantee and salary sacrificed to super, by the right rule', async () => {
    const overview = await superOverview(owner, { view: 'open' });
    const nia = overview.contributions.find((item) => item.payslipId === newSlip)!;
    const oli = overview.contributions.find((item) => item.payslipId === oldSlip)!;
    expect(nia).toMatchObject({
      superGuaranteeCents: 12_000,
      salarySacrificeCents: 5_000,
      owedCents: 17_000,
      due: '2026-12-09',
      rule: 'first_contribution',
    });
    expect(oli).toMatchObject({ owedCents: 17_000, due: '2026-11-20', rule: 'payday' });
    // Draft payslips owe nothing yet.
    expect(overview.contributions.some((item) => item.payslipId === draftSlip)).toBe(false);
  });
});

describe('recording super payments', () => {
  it('is for whoever runs payroll', async () => {
    await expectCode(() => recordSuperPayment(member, pay()), 'FORBIDDEN');
  });

  it('never pays more than a payslip owes, and only released payslips', async () => {
    await expectCode(
      () => recordSuperPayment(owner, pay({ items: [{ payslipId: oldSlip, amount: '170.01' }] })),
      'VALIDATION',
    );
    await expectCode(
      () => recordSuperPayment(owner, pay({ items: [{ payslipId: draftSlip, amount: '10.00' }] })),
      'VALIDATION',
    );
  });

  it('clears super payable in the books, and is late when the fund received it after the due date', async () => {
    const before = await superPayableCents();
    expect(before).toBe(34_000);
    const { id, ledgerEntryId } = await recordSuperPayment(owner, pay({ bankAccountId: bank }));
    expect(ledgerEntryId).not.toBeNull();
    expect(await superPayableCents()).toBe(17_000);

    let oli = (await superOverview(owner, { view: 'open' })).contributions.find(
      (item) => item.payslipId === oldSlip,
    );
    expect(oli).toMatchObject({ state: 'awaiting_receipt', outstandingCents: 0 });

    await markSuperReceived(
      owner,
      markSuperReceivedSchema.parse({ paymentId: id, receivedOn: '2026-11-26' }),
    );
    await expectCode(
      () =>
        markSuperReceived(
          owner,
          markSuperReceivedSchema.parse({ paymentId: id, receivedOn: '2026-11-27' }),
        ),
      'VALIDATION',
    );
    const year = await superOverview(owner, {
      view: 'period',
      from: '2026-07-01',
      to: '2027-06-30',
    });
    oli = year.contributions.find((item) => item.payslipId === oldSlip);
    // Due Friday 20 November; received Thursday 26 November: four business days late.
    expect(oli).toMatchObject({ state: 'paid_late', daysLate: 4, lastReceived: '2026-11-26' });
    expect(year.payments[0]).toMatchObject({ id, amountCents: 17_000, inBooks: true });
  });

  it('voids a payment and reverses it in the books', async () => {
    const { id } = await recordSuperPayment(
      owner,
      pay({ items: [{ payslipId: newSlip, amount: '100.00' }], bankAccountId: bank }),
    );
    expect(await superPayableCents()).toBe(7_000);
    let nia = (await superOverview(owner, { view: 'open' })).contributions.find(
      (item) => item.payslipId === newSlip,
    );
    expect(nia?.outstandingCents).toBe(7_000);
    await expectCode(
      () =>
        voidSuperPayment(
          member,
          voidSuperPaymentSchema.parse({ paymentId: id, reason: 'Typed twice' }),
        ),
      'FORBIDDEN',
    );
    await voidSuperPayment(
      owner,
      voidSuperPaymentSchema.parse({ paymentId: id, reason: 'Typed twice' }),
    );
    expect(await superPayableCents()).toBe(17_000);
    nia = (await superOverview(owner, { view: 'open' })).contributions.find(
      (item) => item.payslipId === newSlip,
    );
    expect(nia?.outstandingCents).toBe(17_000);
  });
});

describe('who sees and changes super payments', () => {
  it('shows another business nothing, and refuses its payslips', async () => {
    const theirs = await superOverview(outsider, { view: 'open' });
    expect(theirs.contributions).toEqual([]);
    expect(theirs.payments).toEqual([]);
    await expectCode(() => recordSuperPayment(outsider, pay()), 'VALIDATION');
  });

  it('lets nobody write the tables directly', async () => {
    const attempt = withRls(owner, (tx) =>
      tx.execute(sql`
        insert into super_payments (tenant_id, sent_on, method, amount, currency)
        values (${tenant}, '2026-11-25', 'fund', 1, 'AUD')`),
    );
    await expect(attempt).rejects.toThrow();
    const seen = (await withRls(member, (tx) =>
      tx.execute(sql`select count(*)::int as n from super_payments`),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
  });
});
