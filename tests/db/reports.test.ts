import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { ROLE_TEMPLATES } from '@/lib/permissions/catalog';
import { getBasStatement } from '@/modules/books/bas-queries';
import { enterBill, payBills } from '@/modules/books/bills';
import { financialYearStart } from '@/modules/books/money';
import { listAccounts, listTaxCodes } from '@/modules/books/queries';
import {
  agedPayables,
  agedReceivables,
  cashFlow,
  generalLedger,
  gstDetail,
  payrollSummary,
} from '@/modules/books/report-queries';
import {
  billPaymentSchema,
  billSchema,
  journalSchema,
  moneySchema,
  setupBooksSchema,
} from '@/modules/books/schemas';
import { recordJournal, recordMoney, setupBooks } from '@/modules/books/service';
import { recordPaymentSchema, saveInvoiceSchema } from '@/modules/invoices/schemas';
import {
  issueCreditNote,
  markInvoiceSent,
  recordPayment,
  saveInvoice,
} from '@/modules/invoices/service';
import { releasePayslips } from '@/modules/payroll/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import {
  addMember,
  contextFor,
  createAuthUser,
  createWorkspace,
  destroyWorkspace,
} from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let alphaTenant: string;
let betaTenant: string;
let users: string[];
let owner: TenantContext;
let bookkeeper: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let start: string;
let quarterEnd: string;
let today: string;

const day = (offset: number) => addDaysToDate(start, offset);

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const account = async (code: string) =>
  (await listAccounts(owner, { includeArchived: true })).find((a) => a.code === code)!.id;
const taxCode = async (code: string) =>
  (await listTaxCodes(owner)).find((t) => t.code === code)!.id;

beforeAll(async () => {
  const alpha = await createWorkspace('Reports Alpha', mail('rep-alpha'));
  const beta = await createWorkspace('Reports Beta', mail('rep-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  const memberId = await addMember(alphaTenant, mail('rep-mem'), 'Max Member', 'member');
  const template = ROLE_TEMPLATES.find((role) => role.key === 'bookkeeper')!;
  const bookkeeperId = await createAuthUser(mail('rep-bk'), 'Bea Bookkeeper');
  const db = adminDb();
  const [role] = (await db.execute(sql`
    insert into roles (tenant_id, key, name) values (${alphaTenant}, 'bookkeeper', 'Bookkeeper')
    returning id`)) as unknown as { id: string }[];
  for (const permission of Object.keys(template.grants)) {
    await db.execute(sql`insert into role_permissions (tenant_id, role_id, permission, scope)
      values (${alphaTenant}, ${role!.id}, ${permission}, null)`);
  }
  await db.execute(sql`insert into tenant_memberships (tenant_id, user_id, role_id, status)
    values (${alphaTenant}, ${bookkeeperId}, ${role!.id}, 'active')`);
  users = [alpha.ownerId, memberId, bookkeeperId, beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  bookkeeper = await contextFor(bookkeeperId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
  today = zonedToday(owner.tenant.timezone);
  start = financialYearStart(addDaysToDate(today, -400), 7);
  const [year, month] = start.split('-').map(Number) as [number, number];
  quarterEnd = `${year}-${String(month + 2).padStart(2, '0')}-30`;

  const setup = setupBooksSchema.parse({
    country: 'AU',
    startDate: start,
    financialYearStartMonth: 7,
  });
  await setupBooks(owner, setup);
  await setupBooks(outsider, setup);

  // Opening position: $5,000 in the bank from the owner.
  await recordJournal(
    owner,
    journalSchema.parse({
      kind: 'opening_balance',
      date: start,
      description: 'Opening balances',
      lines: [{ accountId: await account('090'), debit: '5000.00' }],
    }),
  );
  // An invoice of 1,100 with a 110 credit note and 500 paid.
  const invoice = await saveInvoice(
    owner,
    saveInvoiceSchema.parse({
      customerName: 'Lumen Studio',
      issueDate: day(9),
      dueDate: day(23),
      taxRate: '10',
      lines: [{ description: 'Consulting', quantity: '1', unitPrice: '1000' }],
    }),
  );
  await markInvoiceSent(owner, invoice.id);
  await issueCreditNote(owner, {
    invoiceId: invoice.id,
    date: day(31),
    amount: '110.00',
    reason: 'Discount',
  });
  await recordPayment(
    owner,
    recordPaymentSchema.parse({
      date: day(62),
      allocations: [{ invoiceId: invoice.id, amount: '500.00' }],
    }),
  );
  // Takings, a bill part paid, equipment, and a loan.
  await recordMoney(
    owner,
    moneySchema.parse({
      kind: 'money_in',
      date: day(14),
      bankAccountId: await account('090'),
      description: 'Takings',
      amountsAre: 'inclusive',
      items: [
        { accountId: await account('200'), amount: '550.00', taxCodeId: await taxCode('GST') },
      ],
    }),
  );
  const bill = await enterBill(
    owner,
    billSchema.parse({
      supplierName: 'Harbour Property',
      supplierReference: 'R-77',
      date: day(19),
      dueDate: day(40),
      amountsAre: 'inclusive',
      items: [
        { accountId: await account('469'), amount: '2200.00', taxCodeId: await taxCode('GST-P') },
      ],
    }),
  );
  await payBills(
    owner,
    billPaymentSchema.parse({
      date: day(66),
      bankAccountId: await account('090'),
      allocations: [{ billId: bill.id, amount: '1100.00' }],
    }),
  );
  await recordMoney(
    owner,
    moneySchema.parse({
      kind: 'money_out',
      date: day(35),
      bankAccountId: await account('090'),
      description: 'Laptop',
      amountsAre: 'inclusive',
      items: [
        { accountId: await account('720'), amount: '1650.00', taxCodeId: await taxCode('CAP') },
      ],
    }),
  );
  await recordMoney(
    owner,
    moneySchema.parse({
      kind: 'money_in',
      date: day(40),
      bankAccountId: await account('090'),
      description: 'Bank loan',
      amountsAre: 'no_tax',
      items: [{ accountId: await account('900'), amount: '10000.00', taxCodeId: null }],
    }),
  );
  // Wages: 3,000 gross, 600 withheld, 360 super.
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${alphaTenant}, ${day(30)}::date, ${day(36)}::date) returning id`)) as unknown as {
    id: string;
  }[];
  const [employee] = (await db.execute(sql`
    insert into employees (tenant_id, first_name, last_name, email, user_id)
    values (${alphaTenant}, 'Max', 'Member', ${mail('rep-emp')}, ${memberId}) returning id`)) as unknown as {
    id: string;
  }[];
  await db.execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, currency)
    values (${alphaTenant}, ${roster!.id}, ${employee!.id}, ${memberId}, ${day(30)}::date,
      ${day(36)}::date, ${day(40)}::date, 'Max Member', 6000, 30, 3000, 600, 2400, 12, 360, 'AUD')`);
  await releasePayslips(owner, roster!.id);
}, 180_000);

afterAll(async () => {
  if (alphaTenant) await destroyWorkspace(alphaTenant, users.slice(0, 3));
  if (betaTenant) await destroyWorkspace(betaTenant, users.slice(3));
}, 60_000);

describe('aged receivables and payables', () => {
  it('ages what customers owe on any day, and agrees with the receivables account', async () => {
    const before = await agedReceivables(owner, day(50), 'due');
    // 1,100 less the 110 credit; the payment comes later.
    expect(before.total).toBe('990.00');
    expect(before.contacts[0]?.buckets.d1_30).toBe('990.00');
    const after = await agedReceivables(owner, quarterEnd, 'due');
    expect(after.total).toBe('490.00');
    expect(after.contacts[0]?.documents[0]).toMatchObject({
      reference: 'INV-0001',
      settled: '610.00',
    });
    expect(after.difference).toBe('0.00');
  });

  it('is for whoever may see the books, even without invoices; not for others or another business', async () => {
    expect((await agedReceivables(bookkeeper, quarterEnd, 'due')).total).toBe('490.00');
    await expectCode(() => agedReceivables(member, quarterEnd, 'due'), 'FORBIDDEN');
    expect((await agedReceivables(outsider, quarterEnd, 'due')).total).toBe('0.00');
  });

  it('ages bills by what is still owed, and agrees with the payables account', async () => {
    const report = await agedPayables(owner, quarterEnd, 'due');
    expect(report.total).toBe('1100.00');
    expect(report.contacts[0]?.documents[0]?.reference).toBe('BILL-0001 (R-77)');
    expect(report.difference).toBe('0.00');
    expect((await agedPayables(outsider, quarterEnd, 'due')).total).toBe('0.00');
  });
});

describe('the statement of cash flows', () => {
  it('starts from the opening balance, classifies every dollar and reconciles to profit', async () => {
    const statement = await cashFlow(owner, start, quarterEnd);
    const line = (key: string) => statement.lines.find((row) => row.line === key)?.amount;
    expect(statement.openingCash).toBe('5000.00');
    // 550 takings and 500 paid on the invoice.
    expect(line('receipts_from_customers')).toBe('1050.00');
    // 1,100 on the bill; the 2,400 net pay was never paid from the bank.
    expect(line('payments_to_suppliers_and_employees')).toBe('-1100.00');
    expect(line('gst_on_assets')).toBe('-150.00');
    expect(line('purchase_of_assets')).toBe('-1500.00');
    expect(line('proceeds_from_borrowings')).toBe('10000.00');
    expect(statement.netChange).toBe('8300.00');
    expect(statement.closingCash).toBe('13300.00');
    expect(statement.balanced).toBe(true);
    expect(statement.reconciliation.operating).toBe(statement.operating);
    const bank = (await listAccounts(owner)).find((a) => a.code === '090');
    expect(bank?.balance).toBe('13300.00');
  });
});

describe('the general ledger', () => {
  it('lists every account with balances that agree with the chart, debits equal to credits', async () => {
    const ledger = await generalLedger(owner, start, quarterEnd, start);
    expect(ledger.totalDebits).toBe(ledger.totalCredits);
    const bank = ledger.accounts.find((a) => a.code === '090');
    expect(bank?.opening).toBe('0.00');
    expect(bank?.closing).toBe('13300.00');
    expect(bank?.rows.at(-1)?.balance).toBe('13300.00');
    // Wages are hidden from a bookkeeper, so their ledger has no wages account lines.
    const theirs = await generalLedger(bookkeeper, start, quarterEnd, start);
    expect(theirs.accounts.find((a) => a.code === '477')).toBeUndefined();
    expect(theirs.totalDebits).toBe(theirs.totalCredits);
  });
});

describe('the GST detail report', () => {
  it('lists every taxed line by code and agrees with the BAS and the GST account', async () => {
    const detail = await gstDetail(owner, start, quarterEnd, 'accrual');
    // 100 − 10 on the invoice and credit note, 50 on takings; 200 on rent, 150 on the laptop.
    expect(detail.gstOnSales).toBe('140.00');
    expect(detail.gstOnPurchases).toBe('350.00');
    expect(detail.gstAccountMovement).toBe(detail.net);
    const bas = await getBasStatement(owner, `${start}_${quarterEnd}`);
    expect(bas?.exact.gstOnSales).toBe(detail.gstOnSales);
    expect(bas?.exact.gstOnPurchases).toBe(detail.gstOnPurchases);
    expect(detail.groups.map((group) => group.taxCode)).toEqual(['GST', 'CAP', 'GST-P']);
  });

  it('counts only what was paid on the cash basis', async () => {
    const detail = await gstDetail(owner, start, quarterEnd, 'cash');
    // 50 on takings and 500/990 of the invoice's net 90; 1,100/2,200 of the rent's 200 and the laptop.
    expect(detail.gstOnSales).toBe('95.45');
    expect(detail.gstOnPurchases).toBe('250.00');
  });
});

describe('the payroll summary', () => {
  it('totals pay by employee, only for someone who may see pay', async () => {
    const summary = await payrollSummary(owner, start, quarterEnd);
    expect(summary.rows).toEqual([
      {
        employee: 'Max Member',
        payslips: 1,
        gross: '3000.00',
        withheld: '600.00',
        superAmount: '360.00',
        net: '2400.00',
      },
    ]);
    await expectCode(() => payrollSummary(bookkeeper, start, quarterEnd), 'FORBIDDEN');
  });
});
