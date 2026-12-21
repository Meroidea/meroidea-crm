import 'server-only';

import { and, desc, eq, gte, lt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { reportAccessLogs, REPORT_ACCESS_ACTIONS } from '@/db/schema';
import { addDaysToDate, zonedDateToInstant } from '@/lib/dates';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import { findReport } from './catalog';
import { rowCount, type ReportDocument } from './document';
import { periodQuery } from './periods';

/**
 * The permanent report access log (ADR-120): who generated, downloaded or discussed which report,
 * for which period, and when. Rows are only ever added; the database stamps the person's name and
 * role itself and refuses any change or removal (`app.report_access_logs_permanent`).
 *
 * What a person asked MeroAI is never kept, here or in the audit log (ADR-074): only that they
 * asked, about which report and period.
 */

export type ReportAccessAction = (typeof REPORT_ACCESS_ACTIONS)[number];

const AUDIT_ACTION: Partial<Record<ReportAccessAction, 'export' | 'ai_assist'>> = {
  download_pdf: 'export',
  download_csv: 'export',
  ai_summary: 'ai_assist',
  ai_compare: 'ai_assist',
  ai_analysis: 'ai_assist',
  ai_question: 'ai_assist',
};

/** The period and options of a generated report, as its address holds them. */
function parametersOf(document: ReportDocument, options: Record<string, string | undefined>) {
  const chosen = Object.fromEntries(
    Object.entries(options).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
  return {
    ...periodQuery(document.period),
    ...chosen,
    ...(document.comparedWith ? { compare: '1' } : {}),
  };
}

/**
 * Adds one row to the log, and for downloads and MeroAI the audit row the security rules ask for,
 * in the same transaction: a report is never handed over without its record.
 */
export async function logReportAccess(
  tx: Tx,
  ctx: TenantContext,
  action: ReportAccessAction,
  document: ReportDocument,
  options: Record<string, string | undefined> = {},
  extra: Record<string, string | number | boolean> = {},
): Promise<void> {
  const rows = rowCount(document);
  await tx.insert(reportAccessLogs).values({
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    // Stamped by the database from the person's own profile and role.
    userName: '',
    roleName: '',
    action,
    reportKey: document.key,
    reportTitle: document.title,
    category: document.category,
    periodLabel: document.periodLabel,
    parameters: parametersOf(document, options),
    rowCount: rows,
  });
  const auditAction = AUDIT_ACTION[action];
  if (auditAction) {
    await audit(tx, ctx, {
      action: auditAction,
      entityType: 'report',
      entityId: null,
      context: {
        surface: 'reports',
        report: document.key,
        action,
        rows,
        ...extra,
      },
    });
  }
}

export async function recordReportAccess(
  ctx: TenantContext,
  action: ReportAccessAction,
  document: ReportDocument,
  options: Record<string, string | undefined> = {},
  extra: Record<string, string | number | boolean> = {},
): Promise<void> {
  await withRls(ctx, (tx) => logReportAccess(tx, ctx, action, document, options, extra));
}

// ---------------------------------------------------------------------------------------------
// Reading the log (Admin only: audit.view, checked here and by the database)

export const REPORT_LOG_PAGE_SIZE = 50;

export const ACCESS_ACTION_LABELS: Record<ReportAccessAction, string> = {
  view: 'Generated and viewed',
  download_pdf: 'Downloaded PDF',
  download_csv: 'Downloaded CSV',
  ai_summary: 'MeroAI summary',
  ai_compare: 'MeroAI comparison',
  ai_analysis: 'MeroAI analysis',
  ai_question: 'MeroAI question',
};

const optionalUuid = z.uuid().optional().catch(undefined);
const optionalDate = z.iso.date().optional().catch(undefined);

export const reportLogFiltersSchema = z.object({
  person: optionalUuid,
  report: z
    .string()
    .max(60)
    .regex(/^[a-z-]+$/)
    .optional()
    .catch(undefined),
  action: z.enum(REPORT_ACCESS_ACTIONS).optional().catch(undefined),
  from: optionalDate,
  to: optionalDate,
  cursor: z.string().max(200).optional().catch(undefined),
});
export type ReportLogFilters = z.output<typeof reportLogFiltersSchema>;

const cursorSchema = z.object({
  t: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.uuid(),
});

function decodeCursor(raw: string | undefined): z.output<typeof cursorSchema> | null {
  if (!raw) return null;
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export type ReportLogEntry = {
  id: string;
  createdAt: Date;
  userId: string;
  userName: string;
  roleName: string;
  isSupport: boolean;
  action: ReportAccessAction;
  reportKey: string;
  reportTitle: string;
  category: string;
  periodLabel: string;
  parameters: Record<string, string>;
  rowCount: number;
};

function conditions(ctx: TenantContext, filters: ReportLogFilters): SQL[] {
  const timeZone = ctx.tenant.timezone;
  const where: SQL[] = [eq(reportAccessLogs.tenantId, ctx.tenantId)];
  if (filters.from)
    where.push(gte(reportAccessLogs.createdAt, zonedDateToInstant(timeZone, filters.from)));
  if (filters.to) {
    where.push(
      lt(reportAccessLogs.createdAt, zonedDateToInstant(timeZone, addDaysToDate(filters.to, 1))),
    );
  }
  if (filters.person) where.push(eq(reportAccessLogs.userId, filters.person));
  if (filters.report) where.push(eq(reportAccessLogs.reportKey, filters.report));
  if (filters.action) where.push(eq(reportAccessLogs.action, filters.action));
  const cursor = decodeCursor(filters.cursor);
  if (cursor) {
    where.push(
      sql`(${reportAccessLogs.createdAt}, ${reportAccessLogs.id}) < (${cursor.t}::timestamptz, ${cursor.id}::uuid)`,
    );
  }
  return where;
}

/** One page of the log, newest first, with the filters applied. */
export async function listReportAccess(
  ctx: TenantContext,
  filters: ReportLogFilters,
): Promise<{ entries: ReportLogEntry[]; nextCursor: string | null }> {
  requirePermission(ctx, 'audit.view');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: reportAccessLogs.id,
        createdAt: reportAccessLogs.createdAt,
        cursorAt: sql<string>`to_char(${reportAccessLogs.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        userId: reportAccessLogs.userId,
        userName: reportAccessLogs.userName,
        roleName: reportAccessLogs.roleName,
        isSupport: reportAccessLogs.isSupport,
        action: reportAccessLogs.action,
        reportKey: reportAccessLogs.reportKey,
        reportTitle: reportAccessLogs.reportTitle,
        category: reportAccessLogs.category,
        periodLabel: reportAccessLogs.periodLabel,
        parameters: reportAccessLogs.parameters,
        rowCount: reportAccessLogs.rowCount,
      })
      .from(reportAccessLogs)
      .where(and(...conditions(ctx, filters)))
      .orderBy(desc(reportAccessLogs.createdAt), desc(reportAccessLogs.id))
      .limit(REPORT_LOG_PAGE_SIZE + 1),
  );
  const page = rows.slice(0, REPORT_LOG_PAGE_SIZE);
  const last = page.at(-1);
  return {
    entries: page.map(({ cursorAt, ...row }) => {
      void cursorAt;
      return {
        ...row,
        action: row.action as ReportAccessAction,
        parameters: (row.parameters ?? {}) as Record<string, string>,
      };
    }),
    nextCursor:
      rows.length > REPORT_LOG_PAGE_SIZE && last
        ? Buffer.from(JSON.stringify({ t: last.cursorAt, id: last.id })).toString('base64url')
        : null,
  };
}

/** Everyone who appears in the log and every report in it, for the filters. */
export async function getReportLogFacets(ctx: TenantContext): Promise<{
  people: { id: string; name: string }[];
  reports: { key: string; title: string }[];
}> {
  requirePermission(ctx, 'audit.view');
  return withRls(ctx, async (tx) => {
    const people = (await tx.execute(sql`
      select distinct on (user_id) user_id as id, user_name as name
      from report_access_logs where tenant_id = ${ctx.tenantId}
      order by user_id, created_at desc
      limit 500`)) as unknown as { id: string; name: string }[];
    const reports = (await tx.execute(sql`
      select distinct report_key as key from report_access_logs
      where tenant_id = ${ctx.tenantId} limit 100`)) as unknown as { key: string }[];
    return {
      people: [...people].sort((a, b) => a.name.localeCompare(b.name)),
      reports: reports
        .map((row) => ({ key: row.key, title: findReport(row.key)?.title ?? row.key }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    };
  });
}
