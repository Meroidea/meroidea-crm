import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { ROLE_TEMPLATES } from '@/lib/permissions/catalog';
import { basOverview, getBasSettings, getBasStatement } from '@/modules/books/bas-queries';
import {
  lodgeBas,
  saveBasDraft,
  saveBasSettings,
  voidBasLodgement,
} from '@/modules/books/bas-service';
import { enterBill, payBills } from '@/modules/books/bills';
import { financialYearStart } from '@/modules/books/money';
import {
  entriesForSource,
  getBooksSettings,
  getEntry,
  listAccounts,
  listTaxCodes,
} from '@/modules/books/queries';
import {
  basSettingsSchema,
  billPaymentSchema,
  billSchema,
  lodgeBasSchema,
  moneySchema,
  saveBasDraftSchema,
  setupBooksSchema,
  type BasSettingsFormValues,
} from '@/modules/books/schemas';
import { recordMoney, setupBooks } from '@/modules/books/service';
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
import { withRls } from '@/server/db/with-rls';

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
let alphaUsers: string[];
let betaUsers: string[];
let owner: TenantContext;
let accountant: TenantContext;
let bookkeeper: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let memberId: string;
/** The first quarter of the books, safely in the past. */
let q1: { start: string; end: string; key: string };
let q2Key: string;
let today: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function addTemplateMember(tenantId: string, templateKey: string): Promise<string> {
  const template = ROLE_TEMPLATES.find((role) => role.key === templateKey);
  if (!template) throw new Error(`no ${templateKey} template`);
  const userId = await createAuthUser(mail(`bas-${templateKey}`), `${template.name} Person`);
  const db = adminDb();
  const [role] = (await db.execute(sql`
    insert into roles (tenant_id, key, name) values (${tenantId}, ${templateKey}, ${template.name})
    returning id`)) as unknown as { id: string }[];
  for (const permission of Object.keys(template.grants)) {
    await db.execute(sql`
      insert into role_permissions (tenant_id, role_id, permission, scope)
      values (${tenantId}, ${role!.id}, ${permission}, null)`);
  }
  await db.execute(sql`
    insert into tenant_memberships (tenant_id, user_id, role_id, status)
    values (${tenantId}, ${userId}, ${role!.id}, 'active')`);
  return userId;
}

const account = async (code: string) => {
  const found = (await listAccounts(owner, { includeArchived: true })).find((a) => a.code === code);
  if (!found) throw new Error(`no account ${code}`);
  return found.id;
};
const taxCode = async (code: string) => {
  const found = (await listTaxCodes(owner)).find((t) => t.code === code);
  if (!found) throw new Error(`no tax code ${code}`);
  return found.id;
};

const SETTINGS: BasSettingsFormValues = {
  gstRegistered: true,
  gstFrequency: 'quarterly',
  gstBasis: 'accrual',
  reportingMethod: 'full',
  paygWithholding: true,
  paygInstalments: 'none',
  instalmentAmount: '',
  instalmentRate: '',
  fuelTaxCredits: false,
  wineEqualisationTax: false,
  luxuryCarTax: false,
  fbtInstalments: false,
  lodgesThroughAgent: false,
};

const day = (offset: number) => addDaysToDate(q1.start, offset);

async function money(
  kind: 'money_in' | 'money_out',
  date: string,
  items: { account: string; amount: string; tax: string | null }[],
  ctx = owner,
) {
  return recordMoney(
    ctx,
    moneySchema.parse({
      kind,
      date,
      bankAccountId: await account('090'),
      description: kind === 'money_in' ? 'Takings' : 'Purchase',
      amountsAre: 'inclusive',
      items: await Promise.all(
        items.map(async (item) => ({
          accountId: await account(item.account),
          amount: item.amount,
          taxCodeId: item.tax ? await taxCode(item.tax) : null,
        })),
      ),
    }),
  );
}

beforeAll(async () => {
  const alpha = await createWorkspace('BAS Alpha', mail('bas-alpha'));
  const beta = await createWorkspace('BAS Beta', mail('bas-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  memberId = await addMember(alphaTenant, mail('bas-mem'), 'Max Member', 'member');
  const accountantId = await addTemplateMember(alphaTenant, 'accountant');
  const bookkeeperId = await addTemplateMember(alphaTenant, 'bookkeeper');
  alphaUsers = [alpha.ownerId, memberId, accountantId, bookkeeperId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  accountant = await contextFor(accountantId, alphaTenant);
  bookkeeper = await contextFor(bookkeeperId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
  today = zonedToday(owner.tenant.timezone);

  // Books from the start of last financial year, so whole quarters are in the past.
  const start = financialYearStart(addDaysToDate(today, -400), 7);
  q1 = { start, end: addDaysToDate(addDaysToDate(start, 0).slice(0, 8) + '01', 0), key: '' };
  const [year, month] = start.split('-').map(Number) as [number, number];
  const endMonth = month + 2;
  const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
  q1.end = `${year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  q1.key = `${q1.start}_${q1.end}`;
  const q2Start = addDaysToDate(q1.end, 1);
  const [y2, m2] = q2Start.split('-').map(Number) as [number, number];
  const q2LastDay = new Date(Date.UTC(y2, m2 + 2, 0)).getUTCDate();
  const q2End = `${y2}-${String(m2 + 2).padStart(2, '0')}-${String(q2LastDay).padStart(2, '0')}`;
  q2Key = `${q2Start}_${q2End}`;

  await setupBooks(
    owner,
    setupBooksSchema.parse({ country: 'AU', startDate: start, financialYearStartMonth: 7 }),
  );
  await setupBooks(
    outsider,
    setupBooksSchema.parse({ country: 'AU', startDate: start, financialYearStartMonth: 7 }),
  );

  // Sales: an invoice of 1,000 + 100 GST, then a 110 credit note on it.
  const invoice = await saveInvoice(
    owner,
    saveInvoiceSchema.parse({
      customerName: 'Lumen Studio',
      issueDate: day(9),
      dueDate: day(30),
      taxRate: '10',
      lines: [{ description: 'Consulting', quantity: '1', unitPrice: '1000' }],
    }),
  );
  await markInvoiceSent(owner, invoice.id);
  await issueCreditNote(owner, {
    invoiceId: invoice.id,
    date: day(31),
    amount: '110.00',
    reason: 'Discount agreed',
  });
  // GST-free and export takings.
  await money('money_in', day(14), [
    { account: '200', amount: '500.00', tax: 'FRE' },
    { account: '200', amount: '250.00', tax: 'EXP' },
  ]);
  // A rent bill with a GST-free bank fee line.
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
        { accountId: await account('404'), amount: '30.00', taxCodeId: await taxCode('FRE-P') },
      ],
    }),
  );
  // A computer (capital), entertainment (not on the BAS) and an expense with no tax code.
  await money('money_out', day(35), [{ account: '720', amount: '1650.00', tax: 'CAP' }]);
  await money('money_out', day(36), [{ account: '420', amount: '99.00', tax: 'BASX' }]);
  await money('money_out', day(37), [{ account: '429', amount: '40.00', tax: null }]);

  // Wages: 3,000 gross, 600 withheld, paid in the quarter.
  const db = adminDb();
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${alphaTenant}, ${day(30)}::date, ${day(36)}::date) returning id`)) as unknown as {
    id: string;
  }[];
  const [employee] = (await db.execute(sql`
    insert into employees (tenant_id, first_name, last_name, email, user_id)
    values (${alphaTenant}, 'Max', 'Member', ${mail('bas-emp')}, ${memberId})
    returning id`)) as unknown as { id: string }[];
  await db.execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, currency)
    values (${alphaTenant}, ${roster!.id}, ${employee!.id}, ${memberId}, ${day(30)}::date,
      ${day(36)}::date, ${day(40)}::date, 'Max Member', 6000, 30, 3000, 600, 2400, 12, 360, 'AUD')`);
  await releasePayslips(owner, roster!.id);

  // Part payments either way, for the cash basis.
  await recordPayment(
    owner,
    recordPaymentSchema.parse({
      date: day(62),
      allocations: [{ invoiceId: invoice.id, amount: '500.00' }],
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
}, 180_000);

afterAll(async () => {
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('GST and BAS settings', () => {
  it('start from quarterly, accrual, Simpler BAS until someone saves them', async () => {
    expect(await getBasSettings(owner)).toMatchObject({
      saved: false,
      gstFrequency: 'quarterly',
      gstBasis: 'accrual',
      reportingMethod: 'simpler',
    });
  });

  it('are for whoever prepares the BAS: a bookkeeper is refused, the accountant may', async () => {
    const input = basSettingsSchema.parse(SETTINGS);
    await expectCode(() => saveBasSettings(bookkeeper, input), 'FORBIDDEN');
    await saveBasSettings(accountant, input);
    expect(await getBasSettings(owner)).toMatchObject({ saved: true, reportingMethod: 'full' });
  });

  it('need the notice amount for amount-based instalments', async () => {
    await expectCode(
      () =>
        saveBasSettings(owner, basSettingsSchema.parse({ ...SETTINGS, paygInstalments: 'amount' })),
      'VALIDATION',
    );
  });
});

describe('working out the statement', () => {
  it('lists every quarter since the books began, with its due date', async () => {
    const overview = await basOverview(owner);
    const first = overview?.periods.find((period) => period.key === q1.key);
    expect(first).toMatchObject({ status: 'not_started', overdue: true });
    expect(overview?.nextDue?.key).toBe(q1.key);
  });

  it('works out every label on the accrual basis', async () => {
    const statement = await getBasStatement(owner, q1.key);
    expect(statement).not.toBeNull();
    const l = statement!.labels;
    expect([l.G1, l.G2, l.G3, l.G10, l.G11, l.G14]).toEqual([
      '1740',
      '250',
      '500',
      '1650',
      '2230',
      '30',
    ]);
    expect([l['1A'], l['1B']]).toEqual(['90', '350']);
    expect([l.W1, l.W2, l.W5, l['4']]).toEqual(['3000', '600', '600', '600']);
    expect([l['8A'], l['8B'], l['9']]).toEqual(['690', '350', '340']);
    expect(statement!.netPayable).toBe('340');
    const codes = statement!.checks.map((check) => check.code);
    expect(codes).toContain('uncoded');
    expect(codes).toContain('tax_invoice_needed');
    // Every invoice, bill and purchase posted through its tax code, so the GST account agrees.
    expect(codes).not.toContain('gst_account_differs');
  });

  it('counts GST only as money moves on the cash basis', async () => {
    await saveBasSettings(owner, basSettingsSchema.parse({ ...SETTINGS, gstBasis: 'cash' }));
    try {
      const statement = await getBasStatement(owner, q1.key);
      const l = statement!.labels;
      // 500 + 250 taken, and 500 paid on the invoice (after its credit note).
      expect(l.G1).toBe('1250');
      // 500 of the 990 owed after the credit note: 90 × 500 / 990 = 45.45.
      expect(statement!.exact.gstOnSales).toBe('45.45');
      // 1,100 paid on the 2,230 bill: 1,085.20 of the rent and 14.80 of the fees, in proportion,
      // plus the computer bought outright.
      expect([l.G10, l.G11, l.G14]).toEqual(['1650', '1100', '14']);
      expect(statement!.exact.gstOnPurchases).toBe('248.65');
      expect([l['1A'], l['1B'], l['9']]).toEqual(['45', '248', '397']);
    } finally {
      await saveBasSettings(owner, basSettingsSchema.parse(SETTINGS));
    }
  });

  it('keeps what was typed on a draft and adds it to the labels', async () => {
    await saveBasDraft(
      accountant,
      saveBasDraftSchema.parse({
        periodKey: q1.key,
        manual: { w4: '47.00' },
        notes: 'Checked rent',
      }),
    );
    const statement = await getBasStatement(owner, q1.key);
    expect(statement!.saved).toMatchObject({ status: 'draft', notes: 'Checked rent' });
    expect([statement!.labels.W4, statement!.labels.W5, statement!.labels['9']]).toEqual([
      '47',
      '647',
      '387',
    ]);
    await saveBasDraft(accountant, saveBasDraftSchema.parse({ periodKey: q1.key, manual: {} }));
  });

  it('hides wages from someone who may not see pay, and says the statement needs someone who can', async () => {
    const statement = await getBasStatement(bookkeeper, q1.key);
    expect(statement!.labels.W1).toBe('');
    expect(statement!.payrollVisible).toBe(false);
    const check = statement!.checks.find((candidate) => candidate.code === 'payroll_hidden');
    expect(check?.severity).toBe('error');
  });

  it('is not shown to people without the books, nor to another business', async () => {
    await expectCode(() => getBasStatement(member, q1.key), 'FORBIDDEN');
    const theirs = await getBasStatement(outsider, q1.key);
    expect(theirs?.labels['1A']).toBe('0');
    const seen = await withRls(outsider, (tx) =>
      tx.execute(sql`select count(*)::int as n from bas_returns where tenant_id = ${alphaTenant}`),
    );
    expect((seen as unknown as { n: number }[])[0]?.n).toBe(0);
  });

  it('refuses a period that is not one of the business’s own', async () => {
    expect(await getBasStatement(owner, `${q1.start}_${addDaysToDate(q1.start, 20)}`)).toBeNull();
    expect(await getBasStatement(owner, 'nonsense')).toBeNull();
  });
});

describe('recording the statement as lodged', () => {
  const lodge = (overrides: Partial<Record<string, unknown>> = {}) =>
    lodgeBasSchema.parse({
      periodKey: q1.key,
      lodgedOn: today,
      atoReference: '1234 5678',
      atoDocumentId: '40412345678',
      settle: true,
      expectedNet: '340',
      acknowledged: true,
      ...overrides,
    });

  it('is refused for a bookkeeper, and for figures that changed since they were seen', async () => {
    await expectCode(() => lodgeBas(bookkeeper, lodge()), 'FORBIDDEN');
    await expectCode(() => lodgeBas(accountant, lodge({ expectedNet: '341' })), 'CONFLICT');
  });

  it('keeps the labels, locks the quarter and settles GST and PAYG to the ATO account', async () => {
    const { settlementEntryId } = await lodgeBas(accountant, lodge());
    const settings = await getBooksSettings(owner);
    expect(settings?.lockDate).toBe(q1.end);

    const statement = await getBasStatement(owner, q1.key);
    expect(statement!.saved).toMatchObject({
      status: 'lodged',
      atoReference: '1234 5678',
      atoDocumentId: '40412345678',
    });
    expect(statement!.recomputedDiffers).toBe(false);
    expect(statement!.labels['9']).toBe('340');

    const entry = await getEntry(owner, settlementEntryId!);
    expect(entry).toMatchObject({ kind: 'bas_settlement', date: q1.end, payroll: false });
    expect(entry!.lines.map((line) => [line.accountCode, line.debit, line.credit])).toEqual([
      ['820', '0.00', '260.00'],
      ['840', '260.00', '0.00'],
    ]);
    const balances = await listAccounts(owner, { includeArchived: true });
    // PAYG withheld moved to the ATO too: the ATO account owes exactly label 9.
    expect(balances.find((a) => a.code === '840')?.balance).toBe('340.00');
    expect(balances.find((a) => a.code === '825')?.balance).toBe('0.00');
    expect(balances.find((a) => a.code === '820')?.balance).toBe('0.00');
  });

  it('cannot be lodged twice, edited, or turned lodged from outside the function', async () => {
    await expectCode(() => lodgeBas(accountant, lodge()), 'CONFLICT');
    await expectCode(
      () =>
        saveBasDraft(
          accountant,
          saveBasDraftSchema.parse({ periodKey: q1.key, manual: { w4: '1' } }),
        ),
      'CONFLICT',
    );
    const tamper = await withRls(accountant, (tx) =>
      tx.execute(sql`update bas_returns set status = 'draft' where tenant_id = ${alphaTenant}`),
    ).then(
      () => null,
      (error: unknown) => error,
    );
    expect(tamper).not.toBeNull();
    // Notes may change on drafts only: a lodged statement is out of reach.
    await withRls(accountant, (tx) =>
      tx.execute(sql`update bas_returns set notes = 'changed' where tenant_id = ${alphaTenant}`),
    );
    const statement = await getBasStatement(owner, q1.key);
    expect(statement!.saved?.notes).not.toBe('changed');
  });

  it('carries a sale entered later into the locked quarter onto the next statement', async () => {
    // Only the books manager can still post inside the lock.
    await money('money_in', addDaysToDate(q1.end, -5), [
      { account: '200', amount: '110.00', tax: 'GST' },
    ]);
    const lodged = await getBasStatement(owner, q1.key);
    expect(lodged!.labels['1A']).toBe('90');
    expect(lodged!.recomputedDiffers).toBe(false);

    const next = await getBasStatement(owner, q2Key);
    expect(next!.late).not.toBeNull();
    expect(next!.labels['1A']).toBe('10');
    expect(next!.labels.G1).toBe('110');
    expect(next!.checks.map((check) => check.code)).toContain('late_entries');
  });

  it('can be voided by whoever lodged it, reversing the settlement after the lock', async () => {
    await expectCode(
      () =>
        voidBasLodgement(bookkeeper, {
          id: '00000000-0000-0000-0000-000000000000',
          reason: 'oops',
        }),
      'FORBIDDEN',
    );
    const statement = await getBasStatement(owner, q1.key);
    await voidBasLodgement(accountant, {
      id: statement!.saved!.id,
      reason: 'Recorded the wrong quarter',
    });
    const entries = (await withRls(owner, (tx) =>
      tx.execute(sql`select kind, date::text as date, source_event as event from ledger_entries
                     where tenant_id = ${alphaTenant} and source_type = 'bas_return'
                     order by number`),
    )) as unknown as { kind: string; date: string; event: string }[];
    expect(entries.map((entry) => entry.event)).toEqual([
      'lodged',
      'lodged_payg',
      'voided',
      'voided_payg',
    ]);
    for (const reversal of entries.filter((entry) => entry.kind === 'reversal')) {
      expect(reversal.date > q1.end).toBe(true);
    }
    const balances = await listAccounts(owner, { includeArchived: true });
    expect(balances.find((a) => a.code === '840')?.balance).toBe('0.00');

    const again = await getBasStatement(owner, q1.key);
    expect(again!.saved).toBeNull();
    expect(again!.voided).toHaveLength(1);
    // Worked out afresh, the quarter now includes the late sale.
    expect(again!.labels['1A']).toBe('100');
    const relodged = await lodgeBas(accountant, lodge({ expectedNet: '350' }));
    expect(relodged.id).not.toBe(statement!.saved!.id);
  });

  it('shows the settlement entries only through the statement, never as voidable entries', async () => {
    const statement = await getBasStatement(owner, q1.key);
    expect(statement!.saved?.settlementEntryId).toBeTruthy();
    expect(
      await entriesForSource(owner, 'invoice', '00000000-0000-0000-0000-000000000000'),
    ).toEqual([]);
  });
});
