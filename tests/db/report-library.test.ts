import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { reportAccessLogs } from '@/db/schema';
import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { listAccounts, listTaxCodes } from '@/modules/books/queries';
import { moneySchema, setupBooksSchema } from '@/modules/books/schemas';
import { recordMoney, setupBooks } from '@/modules/books/service';
import { listReportAccess, recordReportAccess } from '@/modules/reports/access-log';
import { libraryFor } from '@/modules/reports/catalog';
import { askReportWithMeroAI } from '@/modules/reports/meroai';
import { reportAiInputSchema } from '@/modules/reports/schemas';
import { documentToCsvRows } from '@/modules/reports/document';
import { generateReport, prepareReport } from '@/modules/reports/generate';
import { startOfMonth } from '@/modules/reports/periods';
import { renderReportPdf } from '@/modules/reports/pdf';
import { hasPermission, type TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

/*
 * The report library and its permanent access log (ADR-120): who may open which report, what a
 * generated report holds, and that the log is append-only, stamped by the database, readable by
 * the Admin alone and never by another business.
 */

// MeroAI's model is stubbed: these tests are about access, data and the record kept.
const generate = vi.hoisted(() =>
  vi.fn(
    async (...args: unknown[]) => (
      void args,
      { response: {}, model: 'test-model', fellBack: false }
    ),
  ),
);
vi.mock('@/server/ai', () => ({
  aiService: {
    isConfigured: () => true,
    generate,
    responseText: () => '## Summary\nIncome rose.',
    modelFor: () => 'test-model',
  },
}));

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let tenantId: string;
let otherTenant: string;
const users: string[] = [];
const otherUsers: string[] = [];
let owner: TenantContext;
let manager: TenantContext;
let staff: TenantContext;
let outsider: TenantContext;
let today: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function expectRefused(run: () => Promise<unknown>) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).not.toBeNull();
}

const keys = (ctx: TenantContext) =>
  libraryFor(ctx.tenant.features, (permission) => hasPermission(ctx, permission)).flatMap(
    (category) => category.reports.map((report) => report.key),
  );

const logRows = async (tenant: string) =>
  (await adminDb().execute(
    sql`select user_id, user_name, role_name, action, report_key from report_access_logs
        where tenant_id = ${tenant} order by created_at`,
  )) as unknown as {
    user_id: string;
    user_name: string;
    role_name: string;
    action: string;
    report_key: string;
  }[];

beforeAll(async () => {
  const one = await createWorkspace(`Library Co ${stamp}`, mail('lib-owner'));
  tenantId = one.tenantId;
  users.push(one.ownerId);
  const two = await createWorkspace(`Library Other ${stamp}`, mail('lib-other'));
  otherTenant = two.tenantId;
  otherUsers.push(two.ownerId);
  const managerId = await addMember(tenantId, mail('lib-manager'), 'Morgan Manager', 'manager');
  const staffId = await addMember(tenantId, mail('lib-staff'), 'Sam Staff', 'member');
  users.push(managerId, staffId);
  owner = await contextFor(one.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  staff = await contextFor(staffId, tenantId);
  outsider = await contextFor(two.ownerId, otherTenant);
  today = zonedToday(owner.tenant.timezone);

  const start = addDaysToDate(startOfMonth(today), -400);
  await setupBooks(
    owner,
    setupBooksSchema.parse({ country: 'AU', startDate: start, financialYearStartMonth: 7 }),
  );
  const accounts = await listAccounts(owner, { includeArchived: true });
  const account = (code: string) => accounts.find((item) => item.code === code)!.id;
  const gst = (await listTaxCodes(owner)).find((code) => code.code === 'GST')!.id;
  // Takings this month and in the month before, so the comparison has something to show.
  for (const [date, amount] of [
    [startOfMonth(today), '550.00'],
    [addDaysToDate(startOfMonth(today), -10), '330.00'],
  ] as const) {
    await recordMoney(
      owner,
      moneySchema.parse({
        kind: 'money_in',
        date,
        bankAccountId: account('090'),
        description: 'Takings',
        amountsAre: 'inclusive',
        items: [{ accountId: account('200'), amount, taxCodeId: gst }],
      }),
    );
  }
});

afterAll(async () => {
  await destroyWorkspace(tenantId, users);
  await destroyWorkspace(otherTenant, otherUsers);
});

describe('who sees which report', () => {
  it('shows the Admin every report', () => {
    expect(keys(owner)).toEqual(
      expect.arrayContaining(['profit-and-loss', 'payroll-summary', 'tpar', 'stock-valuation']),
    );
  });

  it('shows a Manager the library but not the books or pay', async () => {
    const managerKeys = keys(manager);
    expect(managerKeys).toEqual(
      expect.arrayContaining(['hours-worked', 'stock-valuation', 'sales']),
    );
    expect(managerKeys).not.toContain('profit-and-loss');
    expect(managerKeys).not.toContain('payroll-summary');
    await expectCode(() => prepareReport(manager, 'profit-and-loss', {}), 'NOT_FOUND');
    await expectCode(() => prepareReport(manager, 'payroll-summary', {}), 'NOT_FOUND');
  });

  it('keeps Staff out of the library altogether', async () => {
    expect(keys(staff)).toEqual([]);
    await expectCode(() => prepareReport(staff, 'sales', {}), 'NOT_FOUND');
    await expectCode(() => prepareReport(staff, 'hours-worked', {}), 'NOT_FOUND');
  });

  it('answers an unknown report as not found', async () => {
    await expectCode(() => prepareReport(owner, 'no-such-report', {}), 'NOT_FOUND');
  });
});

describe('generating a report', () => {
  it('builds the Profit and Loss for a month, compared with the month before', async () => {
    const prepared = await prepareReport(owner, 'profit-and-loss', {
      from: startOfMonth(today),
      to: today,
    });
    expect(prepared.problem).toBeNull();
    const { document, previous } = await generateReport(owner, prepared, { compare: true });
    expect(previous).not.toBeNull();
    expect(document.comparedWith).not.toBeNull();
    expect(document.metrics.find((metric) => metric.key === 'income')?.value).toBe('500.00');
    const income = document.sections.find((section) => section.compare !== undefined)!;
    expect(income.columns.map((column) => column.label)).toEqual(
      expect.arrayContaining(['Previous', 'Change']),
    );

    const csv = documentToCsvRows(document);
    expect(csv[0]).toEqual(['Profit and Loss']);
    const pdf = await renderReportPdf(document, { generatedAtText: 'today' });
    expect(Buffer.from(pdf.bytes.slice(0, 5)).toString()).toBe('%PDF-');
  });

  it('refuses a period that ends before it starts', async () => {
    const prepared = await prepareReport(owner, 'profit-and-loss', {
      from: today,
      to: addDaysToDate(today, -5),
    });
    expect(prepared.problem).toMatch(/start date is after/);
  });

  it('lets a Manager run a people report', async () => {
    const prepared = await prepareReport(manager, 'hours-worked', {});
    const { document } = await generateReport(manager, prepared);
    expect(document.title).toBe('Hours and Productivity');
  });
});

describe('the report access log', () => {
  it('records each access with the name and role the database knows', async () => {
    const prepared = await prepareReport(owner, 'profit-and-loss', {});
    const { document } = await generateReport(owner, prepared);
    await recordReportAccess(owner, 'view', document);
    await recordReportAccess(owner, 'download_csv', document);
    const mine = await prepareReport(manager, 'hours-worked', {});
    await recordReportAccess(manager, 'view', (await generateReport(manager, mine)).document);

    const rows = await logRows(tenantId);
    expect(rows.map((row) => [row.action, row.report_key])).toEqual([
      ['view', 'profit-and-loss'],
      ['download_csv', 'profit-and-loss'],
      ['view', 'hours-worked'],
    ]);
    expect(rows[0]).toMatchObject({ user_name: `Library Co ${stamp} Owner`, role_name: 'Admin' });
    expect(rows[2]).toMatchObject({ user_name: 'Morgan Manager', role_name: 'Manager' });

    // A download is audited as an export too.
    const audits = (await adminDb().execute(
      sql`select count(*)::int as n from audit_logs
          where tenant_id = ${tenantId} and action = 'export' and entity_type = 'report'`,
    )) as unknown as { n: number }[];
    expect(audits[0]?.n).toBe(1);
  });

  it('ignores a name or time sent with the row', async () => {
    await withRls(manager, (tx) =>
      tx.insert(reportAccessLogs).values({
        tenantId,
        userId: manager.userId,
        userName: 'Someone Else',
        roleName: 'Admin',
        action: 'view',
        reportKey: 'sales',
        reportTitle: 'Sales Performance',
        category: 'sales',
        periodLabel: 'x',
        createdAt: new Date('2001-01-01T00:00:00Z'),
      }),
    );
    const rows = (await adminDb().execute(
      sql`select user_name, role_name, created_at from report_access_logs
          where tenant_id = ${tenantId} and report_key = 'sales'`,
    )) as unknown as { user_name: string; role_name: string; created_at: Date }[];
    expect(rows[0]).toMatchObject({ user_name: 'Morgan Manager', role_name: 'Manager' });
    expect(new Date(rows[0]!.created_at).getUTCFullYear()).toBeGreaterThan(2001);
  });

  it('refuses a row written in another person’s name', async () => {
    await expectRefused(() =>
      withRls(manager, (tx) =>
        tx.insert(reportAccessLogs).values({
          tenantId,
          userId: owner.userId,
          userName: '',
          roleName: '',
          action: 'view',
          reportKey: 'sales',
          reportTitle: 'Sales Performance',
          category: 'sales',
          periodLabel: 'x',
        }),
      ),
    );
  });

  it('refuses rows from someone without the library', async () => {
    await expectRefused(() =>
      withRls(staff, (tx) =>
        tx.insert(reportAccessLogs).values({
          tenantId,
          userId: staff.userId,
          userName: '',
          roleName: '',
          action: 'view',
          reportKey: 'sales',
          reportTitle: 'Sales Performance',
          category: 'sales',
          periodLabel: 'x',
        }),
      ),
    );
  });

  it('is read by the Admin only', async () => {
    const page = await listReportAccess(owner, {});
    expect(page.entries.length).toBeGreaterThanOrEqual(3);
    await expectCode(() => listReportAccess(manager, {}), 'FORBIDDEN');
    const direct = await withRls(manager, (tx) =>
      tx.execute(sql`select count(*)::int as n from report_access_logs`),
    );
    expect((direct as unknown as { n: number }[])[0]?.n).toBe(0);
  });

  it('is never read or written by another business', async () => {
    const theirs = await listReportAccess(outsider, {});
    expect(theirs.entries).toEqual([]);
    const direct = await withRls(outsider, (tx) =>
      tx.execute(
        sql`select count(*)::int as n from report_access_logs where tenant_id = ${tenantId}`,
      ),
    );
    expect((direct as unknown as { n: number }[])[0]?.n).toBe(0);
    await expectRefused(() =>
      withRls(outsider, (tx) =>
        tx.insert(reportAccessLogs).values({
          tenantId,
          userId: outsider.userId,
          userName: '',
          roleName: '',
          action: 'view',
          reportKey: 'sales',
          reportTitle: 'Sales Performance',
          category: 'sales',
          periodLabel: 'x',
        }),
      ),
    );
  });

  it('can never be changed or removed while the business is open', async () => {
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(
          sql`update report_access_logs set user_name = 'x' where tenant_id = ${tenantId}`,
        ),
      ),
    );
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`delete from report_access_logs where tenant_id = ${tenantId}`),
      ),
    );
    // Not even the service role.
    await expectRefused(() =>
      adminDb().execute(
        sql`update report_access_logs set user_name = 'x' where tenant_id = ${tenantId}`,
      ),
    );
    await expectRefused(() =>
      adminDb().execute(sql`delete from report_access_logs where tenant_id = ${tenantId}`),
    );
    expect((await logRows(tenantId)).length).toBeGreaterThanOrEqual(4);
  });
});

describe('MeroAI on a report', () => {
  const ask = (ctx: TenantContext, input: Record<string, unknown>) =>
    askReportWithMeroAI(ctx, reportAiInputSchema.parse(input));

  it('answers from the report and keeps no trace of the question', async () => {
    const secret = `What about project ${stamp}?`;
    const answer = await ask(owner, {
      key: 'profit-and-loss',
      query: { from: startOfMonth(today), to: today },
      mode: 'question',
      question: secret,
    });
    expect(answer.reply).toContain('Income rose.');
    const sent = JSON.stringify(generate.mock.calls.at(-1));
    expect(sent).toContain('crm_data name=\\"report\\"');

    const logged = await logRows(tenantId);
    expect(logged.at(-1)).toMatchObject({ action: 'ai_question', report_key: 'profit-and-loss' });
    const stored = (await adminDb().execute(
      sql`select count(*)::int as n from audit_logs
          where tenant_id = ${tenantId} and action = 'ai_assist' and context::text like ${`%${stamp}%`}`,
    )) as unknown as { n: number }[];
    expect(stored[0]?.n).toBe(0);
    const inLog = (await adminDb().execute(
      sql`select count(*)::int as n from report_access_logs
          where tenant_id = ${tenantId} and parameters::text like ${`%${stamp}%`}`,
    )) as unknown as { n: number }[];
    expect(inLog[0]?.n).toBe(0);
  });

  it('compares with the cycle before using changes worked out in code', async () => {
    await ask(owner, {
      key: 'profit-and-loss',
      query: { from: startOfMonth(today), to: today },
      mode: 'compare',
    });
    expect(JSON.stringify(generate.mock.calls.at(-1))).toContain('crm_data name=\\"comparison\\"');
    expect((await logRows(tenantId)).at(-1)?.action).toBe('ai_compare');
  });

  it('refuses a report the person may not run, before using the model', async () => {
    const calls = generate.mock.calls.length;
    await expectCode(
      () => ask(manager, { key: 'profit-and-loss', query: {}, mode: 'summary' }),
      'NOT_FOUND',
    );
    await expectCode(() => ask(staff, { key: 'sales', query: {}, mode: 'summary' }), 'FORBIDDEN');
    await expectCode(
      () => ask(outsider, { key: 'no-such-report', query: {}, mode: 'summary' }),
      'NOT_FOUND',
    );
    expect(generate.mock.calls.length).toBe(calls);
  });
});
