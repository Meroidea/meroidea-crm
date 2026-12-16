import { sql } from 'drizzle-orm';
import {
  bigint,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenants } from './tenancy';

/**
 * A file a business keeps in its document library. The bytes live in the private `documents`
 * storage bucket; this row points at the current version.
 */
export const libraryDocuments = pgTable(
  'library_documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** Shown to people, without the extension. */
    name: text().notNull(),
    /** Lower-case, without the dot: docx, xlsx, pptx, pdf. */
    extension: text().notNull(),
    mimeType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    /** A free-text folder name; null means the top level. */
    folder: text(),
    /** Server-chosen path in the bucket for the current version. */
    storagePath: text().notNull(),
    /** Counts up each time an edit is saved; also keys the editing session. */
    version: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    /**
     * When the document went to the Bin (ADR-110). Stamped by the database, so the 30 days
     * before it is removed for good cannot be shortened or stretched from a request.
     */
    deletedAt: timestamp({ withTimezone: true }),
    /** Who moved it to the Bin; stamped by the database from the signed-in person. */
    deletedBy: uuid(),
    /**
     * When its files were removed for good, 30 days after it went to the Bin. The row stays as
     * the record of what was deleted, by whom and when; its files are gone.
     */
    purgedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('library_documents_tenant_id_id_key').on(table.tenantId, table.id),
    index('library_documents_list_idx')
      .on(table.tenantId, table.folder, table.name)
      .where(sql`${table.deletedAt} is null`),
    index('library_documents_bin_idx')
      .on(table.tenantId, table.deletedAt.desc(), table.id)
      .where(sql`${table.deletedAt} is not null`),
  ],
);

/** Every saved version of a document, so an earlier one can be downloaded again. */
export const libraryDocumentVersions = pgTable(
  'library_document_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    documentId: uuid().notNull(),
    version: integer().notNull(),
    storagePath: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Who uploaded or saved this version, when known. */
    createdBy: uuid(),
    /**
     * The browser editing session that saved this version (ADR-108). While that session keeps
     * saving, it replaces this version's file instead of adding a version per autosave.
     */
    editSession: uuid(),
  },
  (table) => [
    unique('library_document_versions_key').on(table.tenantId, table.documentId, table.version),
    foreignKey({
      columns: [table.tenantId, table.documentId],
      foreignColumns: [libraryDocuments.tenantId, libraryDocuments.id],
      name: 'library_document_versions_tenant_document_fk',
    }),
  ],
);

/**
 * Who has a document open in the browser editor right now (ADR-108), so others see that someone
 * else is editing it. Each open editor renews its own row every minute; a row past `until` is
 * stale and ignored.
 */
export const libraryDocumentEditors = pgTable(
  'library_document_editors',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    documentId: uuid().notNull(),
    userId: uuid().notNull(),
    until: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.documentId, table.userId] }),
    foreignKey({
      columns: [table.tenantId, table.documentId],
      foreignColumns: [libraryDocuments.tenantId, libraryDocuments.id],
      name: 'library_document_editors_tenant_document_fk',
    }),
  ],
);
