import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';

import { AppError } from '@/lib/errors';
import { enterBill, payBills } from '@/modules/books/bills';
import { listAccounts, listTaxCodes } from '@/modules/books/queries';
import {
  billPaymentSchema,
  billSchema,
  moneySchema,
  setupBooksSchema,
  tparPayeeSchema,
} from '@/modules/books/schemas';
import { recordMoney, setupBooks } from '@/modules/books/service';
import { tparReport } from '@/modules/books/tpar-queries';
import { saveTparPayee, setTparExclusion } from '@/modules/books/tpar-service';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let tenant: string;
let otherTenant: string;
let users: string[];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let sparkBill: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const payee = (name: string, extra: Record<string, unknown> = {}) =>
  tparPayeeSchema.parse({
    id: null,
    name,
    abn: '51 824 753 556',
    addressLine1: '1 Example Street',
    addressLine2: '',
    suburb: 'Sydney',
    state: 'NSW',
    postcode: '2000',
    phone: '',
    reportable: true,
    ...extra,
  });

beforeAll(async () => {
  const workspace = await createWorkspace('TPAR Alpha', `tpar-a-${stamp}@example.com`);
  const other = await createWorkspace('TPAR Beta', `tpar-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const memberId = await addMember(tenant, `tpar-m-${stamp}@example.com`, 'Max Member', 'member');
  users = [workspace.ownerId, memberId, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(memberId, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);
  for (const ctx of [owner, outsider]) {
    await setupBooks(
      ctx,
      setupBooksSchema.parse({
        country: 'AU',
        startDate: '2025-07-01',
        financialYearStartMonth: 7,
      }),
    );
  }
  const accounts = await listAccounts(owner);
  const codes = await listTaxCodes(owner);
  const account = (code: string) => accounts.find((a) => a.code === code)!.id;
  const tax = (code: string) => codes.find((t) => t.code === code)!.id;

  // An electrician's bill of $1,100 including $100 GST, paid half in each financial year.
  const spark = await enterBill(
    owner,
    billSchema.parse({
      supplierName: 'Spark Electrical',
      supplierReference: 'INV-1',
      date: '2026-02-20',
      dueDate: '2026-03-20',
      amountsAre: 'inclusive',
      items: [{ accountId: account('469'), amount: '1100.00', taxCodeId: tax('GST-P') }],
    }),
  );
  sparkBill = spark.id;
  for (const date of ['2026-03-01', '2026-08-01']) {
    await payBills(
      owner,
      billPaymentSchema.parse({
        date,
        bankAccountId: account('090'),
        allocations: [{ billId: spark.id, amount: '550.00' }],
      }),
    );
  }
  // A cleaner paid straight from the bank: $330 including $30 GST.
  await recordMoney(
    owner,
    moneySchema.parse({
      kind: 'money_out',
      date: '2026-02-01',
      bankAccountId: account('090'),
      contactName: 'Clean Co',
      description: 'Office cleaning',
      amountsAre: 'inclusive',
      items: [{ accountId: account('469'), amount: '330.00', taxCodeId: tax('GST-P') }],
    }),
  );
}, 180_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 2));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(2));
}, 60_000);

describe('the taxable payments annual report', () => {
  it('lists everyone paid in the year as unsorted until the business says who is a contractor', async () => {
    const report = await tparReport(owner, '2025-07-01');
    expect(report.dueDate).toBe('2026-08-28');
    expect(report.rows).toEqual([]);
    expect(report.unsorted).toEqual([
      { name: 'Spark Electrical', grossCents: 55_000, payments: 1 },
      { name: 'Clean Co', grossCents: 33_000, payments: 1 },
    ]);
  });

  it('reports what each contractor was paid in the year, with its GST and what is missing', async () => {
    await saveTparPayee(owner, payee('spark electrical'));
    await saveTparPayee(owner, payee('Clean Co', { addressLine1: '' }));
    const report = await tparReport(owner, '2025-07-01');
    expect(report.unsorted).toEqual([]);
    const spark = report.rows.find((row) => row.payee.name === 'spark electrical')!;
    // Only the March payment is in 2025–26, with half the bill's GST.
    expect(spark).toMatchObject({ grossCents: 55_000, gstCents: 5_000, missing: [] });
    const clean = report.rows.find((row) => row.payee.name === 'Clean Co')!;
    expect(clean).toMatchObject({ grossCents: 33_000, gstCents: 3_000, missing: ['Address'] });
    expect(report.totals).toEqual({ grossCents: 88_000, gstCents: 8_000 });
    const next = await tparReport(owner, '2026-07-01');
    expect(next.rows.find((row) => row.payee.name === 'spark electrical')?.grossCents).toBe(55_000);
  });

  it('leaves off a payment for materials only, and brings it back', async () => {
    await setTparExclusion(owner, {
      source: 'bill',
      sourceId: sparkBill,
      reason: 'Materials only',
    });
    let spark = (await tparReport(owner, '2025-07-01')).rows.find(
      (row) => row.payee.name === 'spark electrical',
    )!;
    expect(spark.grossCents).toBe(0);
    expect(spark.payments[0]?.excluded).toBe('Materials only');
    await setTparExclusion(owner, { source: 'bill', sourceId: sparkBill, reason: null });
    spark = (await tparReport(owner, '2025-07-01')).rows.find(
      (row) => row.payee.name === 'spark electrical',
    )!;
    expect(spark.grossCents).toBe(55_000);
  });

  it('refuses a second payee with the same name, and an ABN that fails the check', async () => {
    await expectCode(() => saveTparPayee(owner, payee('Spark  Electrical ')), 'DUPLICATE');
    expect(tparPayeeSchema.safeParse({ ...payee('X'), abn: '12345678901' }).success).toBe(false);
  });
});

describe('who sees it', () => {
  it('is for whoever prepares the tax reporting, and shows another business nothing', async () => {
    await expectCode(() => tparReport(member, '2025-07-01'), 'FORBIDDEN');
    const seen = (await withRls(member, (tx) =>
      tx.execute(sql`select count(*)::int as n from tpar_payees`),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
    const theirs = await tparReport(outsider, '2025-07-01');
    expect(theirs.rows).toEqual([]);
    expect(theirs.unsorted).toEqual([]);
  });
});
