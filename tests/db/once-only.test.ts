import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { creditBill, enterBill, payBills } from '@/modules/books/bills';
import { financialYearStart } from '@/modules/books/money';
import { listAccounts } from '@/modules/books/queries';
import {
  billCreditSchema,
  billPaymentSchema,
  billSchema,
  setupBooksSchema,
} from '@/modules/books/schemas';
import { setupBooks } from '@/modules/books/service';
import { submitExpenseSchema } from '@/modules/expenses/schemas';
import {
  decideExpense,
  markReimbursed,
  submitExpense,
  withdrawExpense,
} from '@/modules/expenses/service';
import {
  creditNoteSchema,
  recordPaymentSchema,
  saveInvoiceSchema,
} from '@/modules/invoices/schemas';
import {
  issueCreditNote,
  markInvoicePaid,
  markInvoiceSent,
  recordPayment,
  saveInvoice,
} from '@/modules/invoices/service';
import { requestLeaveSchema } from '@/modules/timeoff/schemas';
import { listLeaveTypes } from '@/modules/timeoff/queries';
import { cancelLeave, decideLeave, requestLeave } from '@/modules/timeoff/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// The same thing asked for several times at the same moment happens once (ADR-143).
const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const AT_ONCE = 5;

let tenantId: string;
let users: string[];
let owner: TenantContext;
let staff: TenantContext;
let today: string;

beforeAll(async () => {
  const workspace = await createWorkspace(`Once ${stamp}`, mail('once-owner'));
  tenantId = workspace.tenantId;
  const staffId = await addMember(tenantId, mail('once-staff'), 'Sam Staff', 'member');
  users = [workspace.ownerId, staffId];
  owner = await contextFor(workspace.ownerId, tenantId);
  staff = await contextFor(staffId, tenantId);
  today = zonedToday(owner.tenant.timezone);
  const start = financialYearStart(today, 7);
  await setupBooks(
    owner,
    setupBooksSchema.parse({ country: 'AU', startDate: start, financialYearStartMonth: 7 }),
  );
});

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, users);
});

async function race(runs: (() => Promise<unknown>)[]): Promise<number> {
  const results = await Promise.allSettled(runs.map((run) => run()));
  return results.filter((result) => result.status === 'fulfilled').length;
}
const repeat = (run: () => Promise<unknown>) => Array.from({ length: AT_ONCE }, () => run);

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const [row] = (await adminDb().execute(query)) as unknown as T[];
  return row!;
}

async function sentInvoice(): Promise<string> {
  const { id } = await saveInvoice(
    owner,
    saveInvoiceSchema.parse({
      customerName: 'Lumen Studio',
      issueDate: today,
      dueDate: addDaysToDate(today, 14),
      taxRate: '10',
      lines: [{ description: 'Work', quantity: '1', unitPrice: '100' }],
    }),
  );
  await markInvoiceSent(owner, id);
  return id;
}

const invoiceOwes = (id: string) =>
  one<{ balance: string }>(sql`select app.invoice_balance(${tenantId}, ${id})::text as balance`);

describe('money', () => {
  it('an invoice is never paid for more than it owes', async () => {
    const id = await sentInvoice(); // 110.00 with tax
    const part = () =>
      recordPayment(
        owner,
        recordPaymentSchema.parse({
          date: today,
          payerName: 'Lumen',
          allocations: [{ invoiceId: id, amount: '60' }],
        }),
      );
    expect(await race(repeat(part))).toBe(1);
    expect((await invoiceOwes(id)).balance).toBe('50.00');
  });

  it('“Mark paid” pressed many times takes one payment', async () => {
    const id = await sentInvoice();
    expect(await race(repeat(() => markInvoicePaid(owner, id)))).toBe(1);
    expect((await invoiceOwes(id)).balance).toBe('0.00');
  });

  it('a payment and a credit cannot both take the last of an invoice', async () => {
    const id = await sentInvoice();
    const credit = () =>
      issueCreditNote(
        owner,
        creditNoteSchema.parse({ invoiceId: id, date: today, amount: '110', reason: 'Returned' }),
      );
    expect(await race([credit, () => markInvoicePaid(owner, id), credit])).toBe(1);
    expect((await invoiceOwes(id)).balance).toBe('0.00');
  });

  it('a supplier’s bill is never paid or credited for more than it owes', async () => {
    const accounts = await listAccounts(owner);
    const rent = accounts.find((row) => row.code === '469')!.id;
    const bank = accounts.find((row) => row.isBank)!.id;
    const { id } = await enterBill(
      owner,
      billSchema.parse({
        supplierName: 'Harbour Properties',
        supplierReference: `INV-${stamp}`,
        date: today,
        dueDate: addDaysToDate(today, 14),
        amountsAre: 'no_tax',
        items: [{ accountId: rent, amount: '100', taxCodeId: null }],
      }),
    );
    const pay = () =>
      payBills(
        owner,
        billPaymentSchema.parse({
          date: today,
          bankAccountId: bank,
          allocations: [{ billId: id, amount: '60' }],
        }),
      );
    const credit = () =>
      creditBill(
        owner,
        billCreditSchema.parse({
          billId: id,
          date: today,
          amount: '60',
          reason: 'Returned',
          accountId: rent,
        }),
      );
    expect(await race([pay, credit, pay, credit, pay])).toBe(1);
    const row = await one<{ balance: string }>(
      sql`select app.bill_balance(${tenantId}, ${id})::text as balance`,
    );
    expect(row.balance).toBe('40.00');
  });
});

describe('decisions', () => {
  const audits = async (entity: string, id: string) =>
    (
      await one<{ total: number }>(sql`
        select count(*)::int as total from audit_logs
        where tenant_id = ${tenantId} and entity_id = ${id} and entity_type = ${entity}
          and action in ('update', 'delete')`)
    ).total;

  it('an expense is approved, and paid back, once', async () => {
    for (let round = 0; round < 3; round += 1) {
      const { id } = await submitExpense(
        staff,
        submitExpenseSchema.parse({
          spentOn: today,
          category: 'Other',
          amount: '42.50',
          description: 'Sample',
        }),
      );
      const decide = (decision: 'approved' | 'declined') => () =>
        decideExpense(owner, { id, decision, note: null });
      expect(
        await race([
          decide('approved'),
          decide('declined'),
          () => withdrawExpense(staff, id),
          decide('approved'),
        ]),
      ).toBe(1);
      expect(await audits('expense_claim', id)).toBe(1);

      const paid = await submitExpense(
        staff,
        submitExpenseSchema.parse({
          spentOn: today,
          category: 'Other',
          amount: '10',
          description: 'Sample',
        }),
      );
      await decideExpense(owner, { id: paid.id, decision: 'approved', note: null });
      expect(await race(repeat(() => markReimbursed(owner, paid.id)))).toBe(1);
    }
  });

  it('a leave request is decided once', async () => {
    const [type] = await listLeaveTypes(owner);
    for (let round = 1; round <= 3; round += 1) {
      const { id } = await requestLeave(
        staff,
        requestLeaveSchema.parse({
          leaveTypeId: type!.id,
          startsOn: `2031-0${round}-03`,
          endsOn: `2031-0${round}-03`,
          days: '1',
          note: '',
        }),
      );
      const decide = (decision: 'approved' | 'declined') => () =>
        decideLeave(owner, { id, decision, note: null });
      expect(
        await race([decide('declined'), decide('approved'), () => cancelLeave(staff, id)]),
      ).toBe(1);
      expect(await audits('leave_request', id)).toBe(1);
    }
  });
});
