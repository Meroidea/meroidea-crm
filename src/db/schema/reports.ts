import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenants } from './tenancy';

export const REPORT_ACCESS_ACTIONS = [
  'view',
  'download_pdf',
  'download_csv',
  'ai_summary',
  'ai_compare',
  'ai_analysis',
  'ai_question',
] as const;

/**
 * Every time a report in the library was generated, downloaded or discussed with MeroAI
 * (ADR-120). Permanent: sessions may only append; a trigger stamps who did it (their name and
 * role at the time, from the database, never from the request) and refuses every change and
 * every removal except deleting a business that is already suspended (ADR-056).
 *
 * `user_id` has no foreign key on purpose: like `audit_logs`, the record outlives the membership
 * (a platform owner's support seat is removed when they leave), so the name is kept beside it.
 */
export const reportAccessLogs = pgTable(
  'report_access_logs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid().notNull(),
    userName: text().notNull(),
    roleName: text().notNull(),
    isSupport: boolean().notNull().default(false),
    action: text().notNull(),
    reportKey: text().notNull(),
    reportTitle: text().notNull(),
    category: text().notNull(),
    periodLabel: text().notNull(),
    /** The period and options chosen, as the report's address holds them. Never a record's words. */
    parameters: jsonb().notNull().default({}),
    /** Rows the report held when it was generated. */
    rowCount: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('report_access_logs_tenant_id_id_key').on(table.tenantId, table.id),
    index('report_access_logs_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('report_access_logs_tenant_user_idx').on(table.tenantId, table.userId, table.createdAt),
    index('report_access_logs_tenant_report_idx').on(
      table.tenantId,
      table.reportKey,
      table.createdAt,
    ),
    check(
      'report_access_logs_action',
      sql`${table.action} in ('view', 'download_pdf', 'download_csv', 'ai_summary', 'ai_compare', 'ai_analysis', 'ai_question')`,
    ),
    check('report_access_logs_row_count', sql`${table.rowCount} >= 0`),
  ],
);
