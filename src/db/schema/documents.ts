import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { contacts } from './crm';
import { opportunities, opportunityItems, pipelineStages, pipelines } from './sales';
import { tenantMemberships, tenants } from './tenancy';

/**
 * Record documents, milestone 10 (docs/database.md §6, ADR-010, ADR-106): what a business needs
 * from a customer (document types), the checklist of it on each record (requirements), and the
 * files that satisfy it (documents). Distinct from the shared document library (ADR-030).
 */

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
};

/**
 * Where a document belongs. `contact`: once per person, reused by every opportunity they have.
 * `opportunity`: once per opportunity. `item`: once per opportunity item.
 */
export const documentLevel = pgEnum('document_level', ['contact', 'opportunity', 'item']);
export const documentStatus = pgEnum('document_status', [
  'pending',
  'received',
  'verified',
  'rejected',
  'waived',
]);

export const documentTypes = pgTable(
  'document_types',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    description: text(),
    level: documentLevel().notNull().default('contact'),
    /** Only opportunities in this pipeline need it; null for every pipeline. */
    pipelineId: uuid(),
    /** Added to the checklist of every new record it applies to. */
    isRequired: boolean().notNull().default(false),
    /** Downloading its files needs `documents.download`; otherwise `documents.view` is enough. */
    isSensitive: boolean().notNull().default(true),
    position: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    ...timestamps,
  },
  (table) => [
    unique('document_types_tenant_id_id_key').on(table.tenantId, table.id),
    unique('document_types_tenant_name_key').on(table.tenantId, table.name),
    foreignKey({
      columns: [table.tenantId, table.pipelineId],
      foreignColumns: [pipelines.tenantId, pipelines.id],
      name: 'document_types_tenant_pipeline_fk',
    }),
  ],
);

export const documentRequirements = pgTable(
  'document_requirements',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    documentTypeId: uuid().notNull(),
    contactId: uuid().notNull(),
    /** Set for opportunity- and item-level types. */
    opportunityId: uuid(),
    /** Set for item-level types. */
    opportunityItemId: uuid(),
    status: documentStatus().notNull().default('pending'),
    expiresOn: date({ mode: 'string' }),
    dueDate: date({ mode: 'string' }),
    notes: text(),
    rejectionReason: text(),
    /** Who verified, rejected or waived it, and when. Written by the database's guard trigger. */
    verifiedBy: uuid(),
    verifiedAt: timestamp({ withTimezone: true }),
    ...timestamps,
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('document_requirements_tenant_id_id_key').on(table.tenantId, table.id),
    unique('document_requirements_one_per_record_key')
      .on(
        table.tenantId,
        table.documentTypeId,
        table.contactId,
        table.opportunityId,
        table.opportunityItemId,
      )
      .nullsNotDistinct(),
    index('document_requirements_contact_idx').on(table.tenantId, table.contactId),
    index('document_requirements_opportunity_idx')
      .on(table.tenantId, table.opportunityId)
      .where(sql`${table.opportunityId} is not null`),
    index('document_requirements_expiry_idx')
      .on(table.tenantId, table.expiresOn)
      .where(sql`${table.expiresOn} is not null`),
    foreignKey({
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
      name: 'document_requirements_tenant_type_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
      name: 'document_requirements_tenant_contact_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityId],
      foreignColumns: [opportunities.tenantId, opportunities.id],
      name: 'document_requirements_tenant_opportunity_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityItemId],
      foreignColumns: [opportunityItems.tenantId, opportunityItems.id],
      name: 'document_requirements_tenant_item_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.verifiedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'document_requirements_tenant_verified_by_fk',
    }),
  ],
);

/**
 * A link a customer uses to upload requested documents without an account (ADR-106 §16). Only the
 * link's sha256 is stored; sessions are never granted the column. The link only takes files: it
 * never shows or returns one.
 */
export const documentRequests = pgTable(
  'document_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid().notNull(),
    /** The opportunity it was sent from, if any; the link closes with it. */
    opportunityId: uuid(),
    tokenHash: text().notNull().unique('document_requests_token_hash_key'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Shown to the customer on the upload page. */
    message: text(),
    /** Whether the link went to the customer by email (else it was shown to the sender). */
    emailed: boolean().notNull().default(false),
    lastUploadAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('document_requests_tenant_id_id_key').on(table.tenantId, table.id),
    index('document_requests_contact_idx').on(table.tenantId, table.contactId),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
      name: 'document_requests_tenant_contact_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityId],
      foreignColumns: [opportunities.tenantId, opportunities.id],
      name: 'document_requests_tenant_opportunity_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'document_requests_tenant_created_by_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.revokedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'document_requests_tenant_revoked_by_fk',
    }),
  ],
);

/** The checklist items a request asks for. */
export const documentRequestItems = pgTable(
  'document_request_items',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    requestId: uuid().notNull(),
    requirementId: uuid().notNull(),
  },
  (table) => [
    unique('document_request_items_tenant_id_id_key').on(table.tenantId, table.id),
    unique('document_request_items_one_key').on(
      table.tenantId,
      table.requestId,
      table.requirementId,
    ),
    index('document_request_items_requirement_idx').on(table.tenantId, table.requirementId),
    foreignKey({
      columns: [table.tenantId, table.requestId],
      foreignColumns: [documentRequests.tenantId, documentRequests.id],
      name: 'document_request_items_tenant_request_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.requirementId],
      foreignColumns: [documentRequirements.tenantId, documentRequirements.id],
      name: 'document_request_items_tenant_requirement_fk',
    }),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid().notNull(),
    opportunityId: uuid(),
    opportunityItemId: uuid(),
    requirementId: uuid(),
    documentTypeId: uuid(),
    /** The name it was uploaded with, for display only. */
    fileName: text().notNull(),
    /** `{tenant_id}/contacts/{contact_id}/{uuid}.{ext}`, always chosen by the server. */
    storagePath: text().notNull().unique('documents_storage_path_key'),
    mimeType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    sha256: text(),
    /** Null only for a file the customer sent through a request link. */
    uploadedBy: uuid(),
    documentRequestId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
    deletedBy: uuid(),
  },
  (table) => [
    unique('documents_tenant_id_id_key').on(table.tenantId, table.id),
    index('documents_contact_idx')
      .on(table.tenantId, table.contactId)
      .where(sql`${table.deletedAt} is null`),
    index('documents_opportunity_idx')
      .on(table.tenantId, table.opportunityId)
      .where(sql`${table.deletedAt} is null`),
    index('documents_requirement_idx')
      .on(table.tenantId, table.requirementId)
      .where(sql`${table.deletedAt} is null`),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
      name: 'documents_tenant_contact_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityId],
      foreignColumns: [opportunities.tenantId, opportunities.id],
      name: 'documents_tenant_opportunity_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityItemId],
      foreignColumns: [opportunityItems.tenantId, opportunityItems.id],
      name: 'documents_tenant_item_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.requirementId],
      foreignColumns: [documentRequirements.tenantId, documentRequirements.id],
      name: 'documents_tenant_requirement_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
      name: 'documents_tenant_type_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.uploadedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'documents_tenant_uploaded_by_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.documentRequestId],
      foreignColumns: [documentRequests.tenantId, documentRequests.id],
      name: 'documents_tenant_request_fk',
    }),
    check(
      'documents_uploader',
      sql`${table.uploadedBy} is not null or ${table.documentRequestId} is not null`,
    ),
    foreignKey({
      columns: [table.tenantId, table.deletedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'documents_tenant_deleted_by_fk',
    }),
  ],
);

/**
 * Documents an opportunity must have settled (verified or waived) before it may enter a stage:
 * a stage gate beside required fields and the stage checklist (ADR-106). Contact-level types are
 * checked on the opportunity's person, opportunity-level ones on the opportunity, item-level ones
 * on each of its live items. A gated type also goes on the checklists of that pipeline.
 */
export const pipelineStageDocuments = pgTable(
  'pipeline_stage_documents',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    stageId: uuid().notNull(),
    documentTypeId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('pipeline_stage_documents_tenant_id_id_key').on(table.tenantId, table.id),
    unique('pipeline_stage_documents_one_key').on(
      table.tenantId,
      table.stageId,
      table.documentTypeId,
    ),
    index('pipeline_stage_documents_type_idx').on(table.tenantId, table.documentTypeId),
    foreignKey({
      columns: [table.tenantId, table.stageId],
      foreignColumns: [pipelineStages.tenantId, pipelineStages.id],
      name: 'pipeline_stage_documents_tenant_stage_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.tenantId, table.documentTypeId],
      foreignColumns: [documentTypes.tenantId, documentTypes.id],
      name: 'pipeline_stage_documents_tenant_type_fk',
    }),
  ],
);
