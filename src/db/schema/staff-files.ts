import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { employees } from './hiring';
import { tenants } from './tenancy';

/**
 * What a business keeps on file about one of its staff (ADR-133): identity documents, the right to
 * work, qualifications, CVs and paper contracts. A renewal is a new row that names the one it
 * replaces, so the history stays. The file is optional: a qualification can be recorded first.
 */
export const employeeDocuments = pgTable(
  'employee_documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    /** identity | work_rights | qualification | cv | contract | other */
    category: text().notNull(),
    /** A key from src/modules/staff-files/catalog.ts, such as passport or first_aid. */
    documentType: text().notNull(),
    title: text().notNull(),
    issuer: text(),
    issuedOn: date({ mode: 'string' }),
    expiresOn: date({ mode: 'string' }),
    /** Server-chosen, always under the person's own folder; null when no file was added. */
    storagePath: text(),
    fileName: text(),
    mimeType: text(),
    sizeBytes: bigint({ mode: 'number' }),
    sha256: text(),
    /** The document this one renews. */
    replacesId: uuid(),
    /** Set once a renewal of this document has been checked; it is history from then on. */
    supersededAt: timestamp({ withTimezone: true }),
    /** Null while a document the person sent in themselves waits for an admin to check it. */
    checkedAt: timestamp({ withTimezone: true }),
    checkedBy: uuid(),
    uploadedBy: uuid(),
    /** Which reminder was last emailed to a person who has no login. Never granted to sessions. */
    remindedStage: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid(),
    /** The stored file is deleted at the same time; the row says what was there. */
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid(),
  },
  (table) => [
    unique('employee_documents_tenant_id_id_key').on(table.tenantId, table.id),
    unique('employee_documents_person_id_key').on(table.tenantId, table.employeeId, table.id),
    unique('employee_documents_storage_path_key').on(table.storagePath),
    index('employee_documents_person_idx')
      .on(table.tenantId, table.employeeId, table.createdAt.desc())
      .where(sql`${table.deletedAt} is null`),
    index('employee_documents_expiry_idx')
      .on(table.tenantId, table.expiresOn)
      .where(sql`${table.deletedAt} is null and ${table.supersededAt} is null`),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'employee_documents_tenant_employee_fk',
    }),
    // Includes the person, so a renewal can never point at someone else's document.
    foreignKey({
      columns: [table.tenantId, table.employeeId, table.replacesId],
      foreignColumns: [table.tenantId, table.employeeId, table.id],
      name: 'employee_documents_replaces_fk',
    }),
    check(
      'employee_documents_category_check',
      sql`${table.category} in ('identity', 'work_rights', 'qualification', 'cv', 'contract', 'other')`,
    ),
    check(
      'employee_documents_dates_in_order',
      sql`${table.expiresOn} is null or ${table.issuedOn} is null or ${table.expiresOn} >= ${table.issuedOn}`,
    ),
    // A row can only name a file in its own person's folder, whoever writes it.
    check(
      'employee_documents_own_folder',
      sql`${table.storagePath} is null or ${table.storagePath} ~ ('^' || ${table.tenantId}::text || '/staff/' || ${table.employeeId}::text || '/[0-9a-f-]{36}[.][a-z]{3,4}$')`,
    ),
    check(
      'employee_documents_file_whole',
      sql`(${table.storagePath} is null) = (${table.fileName} is null)`,
    ),
  ],
);

/** A note an admin wrote about a member of staff. The person it is about never sees it. */
export const employeeNotes = pgTable(
  'employee_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    body: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid().notNull(),
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid(),
  },
  (table) => [
    unique('employee_notes_tenant_id_id_key').on(table.tenantId, table.id),
    index('employee_notes_person_idx')
      .on(table.tenantId, table.employeeId, table.createdAt.desc())
      .where(sql`${table.deletedAt} is null`),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'employee_notes_tenant_employee_fk',
    }),
    check('employee_notes_body_check', sql`length(${table.body}) between 1 and 4000`),
  ],
);

/** When someone can usually work, one row per day of the week (1 is Monday). No row: not said. */
export const employeeAvailability = pgTable(
  'employee_availability',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    weekday: smallint().notNull(),
    /** any | between | none */
    kind: text().notNull(),
    fromTime: time(),
    toTime: time(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.employeeId, table.weekday] }),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'employee_availability_tenant_employee_fk',
    }),
    check('employee_availability_weekday_check', sql`${table.weekday} between 1 and 7`),
    check('employee_availability_kind_check', sql`${table.kind} in ('any', 'between', 'none')`),
    check(
      'employee_availability_times_check',
      sql`(${table.kind} = 'between') = (${table.fromTime} is not null and ${table.toTime} is not null)`,
    ),
  ],
);
