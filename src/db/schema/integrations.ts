import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { ledgerEntries } from './books';
import { socialAccounts } from './social';
import { tenantMemberships, tenants } from './tenancy';

/*
 * Phase 4 integrations (ADR-117): a business's own mailbox over IMAP and SMTP, a personal
 * calendar feed, webhooks in and out, and daily sales totals from a point of sale.
 */

/**
 * A business's own mailbox, read over IMAP and sent from over SMTP (ADR-117). It is an email
 * account in the inbox (`social_accounts`, platform `email`, external id = the address), so
 * threads, replies, notes and the Bin work as for any inbox. The password is sealed in
 * `social_account_credentials`; nothing here is secret. Only the sync (privileged connection)
 * writes the position columns.
 */
export const emailMailboxes = pgTable(
  'email_mailboxes',
  {
    accountId: uuid().primaryKey(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    imapHost: text().notNull(),
    imapPort: integer().notNull(),
    smtpHost: text().notNull(),
    smtpPort: integer().notNull(),
    username: text().notNull(),
    /** IMAP's UIDVALIDITY for INBOX: when it changes, numbering restarts. */
    uidValidity: bigint({ mode: 'number' }),
    /** The highest UID already read; only newer messages are fetched. */
    lastUid: bigint({ mode: 'number' }),
    /** A sync holds the mailbox for two minutes, so two never read it at once. */
    syncClaimedAt: timestamp({ withTimezone: true }),
    lastCheckedAt: timestamp({ withTimezone: true }),
    /** What went wrong last, in our own words; never a server reply or a password. */
    lastError: text(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.accountId],
      foreignColumns: [socialAccounts.tenantId, socialAccounts.id],
      name: 'email_mailboxes_account_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'email_mailboxes_created_by_fk',
    }),
    index('email_mailboxes_tenant_idx').on(table.tenantId, table.lastCheckedAt),
    check('email_mailboxes_imap_port', sql`${table.imapPort} in (993, 143)`),
    check('email_mailboxes_smtp_port', sql`${table.smtpPort} in (465, 587)`),
  ],
);

/**
 * A person's private calendar feed (ADR-117): their open tasks with a due date and their
 * published shifts, as an iCalendar address a calendar app subscribes to. Only the link's sha256
 * is stored, and sessions are never granted it.
 */
export const calendarFeeds = pgTable(
  'calendar_feeds',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid().notNull(),
    tokenHash: text().notNull().unique('calendar_feeds_token_hash_key'),
    lastFetchedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('calendar_feeds_tenant_id_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.userId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'calendar_feeds_tenant_user_fk',
    }),
    // One live feed per person per business: a new one replaces it.
    uniqueIndex('calendar_feeds_live_key')
      .on(table.tenantId, table.userId)
      .where(sql`${table.revokedAt} is null`),
  ],
);

/**
 * A key another system uses to send events in (ADR-117): a point of sale's daily totals or an
 * accounting system's invoice status. Only the key's sha256 is stored. A key acts as the person
 * who made it, through the module services, so it can never do more than they can.
 */
export const webhookKeys = pgTable(
  'webhook_keys',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** pos_sales | invoice_status */
    kind: text().notNull(),
    /** The key's first characters, so people can tell keys apart. Not secret. */
    keyPrefix: text().notNull(),
    keyHash: text().notNull().unique('webhook_keys_key_hash_key'),
    /**
     * pos_sales: `{ bankAccountId?, incomeAccountId?, taxCodeId? }`, where the day's takings are
     * posted in the books when bookkeeping is on.
     */
    settings: jsonb().notNull().default({}),
    lastUsedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('webhook_keys_tenant_id_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'webhook_keys_created_by_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.revokedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'webhook_keys_revoked_by_fk',
    }),
    check('webhook_keys_kind', sql`${table.kind} in ('pos_sales', 'invoice_status')`),
    check('webhook_keys_name_length', sql`char_length(${table.name}) between 1 and 80`),
  ],
);

/**
 * What arrived through a key: one row per event id, so a retried request is applied once, and
 * a log the business can read. Never the request body: only what was done, in our own words.
 */
export const webhookReceipts = pgTable(
  'webhook_receipts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    keyId: uuid().notNull(),
    /** The sender's own id for the event (or the sale's id), for idempotency. */
    eventId: text().notNull(),
    /** applied | unchanged | refused */
    outcome: text().notNull(),
    message: text(),
    /** What it changed: a daily sale or an invoice. */
    subjectType: text(),
    subjectId: uuid(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.keyId],
      foreignColumns: [webhookKeys.tenantId, webhookKeys.id],
      name: 'webhook_receipts_key_fk',
    }).onDelete('cascade'),
    unique('webhook_receipts_event_key').on(table.keyId, table.eventId),
    index('webhook_receipts_tenant_idx').on(table.tenantId, table.receivedAt.desc()),
    check('webhook_receipts_outcome', sql`${table.outcome} in ('applied', 'unchanged', 'refused')`),
  ],
);

/**
 * An address Meroidea posts JSON to when something happens (ADR-117). The signing secret is
 * sealed with encryptField and shown once; sessions are never granted it. Deliveries read the
 * record as the person who saved the endpoint, so they never carry more than that person sees.
 */
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** https only, a public host, checked when saved and again before every delivery. */
    url: text().notNull(),
    events: text().array().notNull(),
    secretCiphertext: text().notNull(),
    isActive: boolean().notNull().default(true),
    /** After repeated failures the endpoint pauses itself; this says why. */
    pausedReason: text(),
    lastSuccessAt: timestamp({ withTimezone: true }),
    lastFailureAt: timestamp({ withTimezone: true }),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('webhook_endpoints_tenant_id_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'webhook_endpoints_created_by_fk',
    }),
    check(
      'webhook_endpoints_url',
      sql`${table.url} ~ '^https://' and char_length(${table.url}) <= 500`,
    ),
    check('webhook_endpoints_name_length', sql`char_length(${table.name}) between 1 and 80`),
    check('webhook_endpoints_events', sql`cardinality(${table.events}) between 1 and 20`),
  ],
);

/**
 * One event to post to one endpoint. Written only by the database's triggers when the event
 * really happened; ids only. The sender builds the body when it posts.
 */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    endpointId: uuid().notNull(),
    eventType: text().notNull(),
    subjectType: text().notNull(),
    subjectId: uuid().notNull(),
    dedupeKey: text().notNull(),
    /** pending | sent | failed (will retry) | abandoned */
    status: text().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp({ withTimezone: true }),
    responseStatus: integer(),
    error: text(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.endpointId],
      foreignColumns: [webhookEndpoints.tenantId, webhookEndpoints.id],
      name: 'webhook_deliveries_endpoint_fk',
    }).onDelete('cascade'),
    unique('webhook_deliveries_dedupe_key').on(table.endpointId, table.dedupeKey),
    index('webhook_deliveries_due_idx')
      .on(table.tenantId, table.nextAttemptAt)
      .where(sql`${table.status} in ('pending', 'failed')`),
    index('webhook_deliveries_endpoint_idx').on(
      table.tenantId,
      table.endpointId,
      table.occurredAt.desc(),
    ),
    check(
      'webhook_deliveries_status',
      sql`${table.status} in ('pending', 'sent', 'failed', 'abandoned')`,
    ),
  ],
);

/**
 * A day's takings from a point of sale or typed in (ADR-117). When bookkeeping is on, posting it
 * records the money in the books through the books service; the entry is linked here.
 */
export const dailySales = pgTable(
  'daily_sales',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    businessDate: date({ mode: 'string' }).notNull(),
    /** The shop, register or site, as the point of sale names it. */
    location: text().notNull().default(''),
    /** webhook | manual */
    source: text().notNull(),
    /** The point of sale's own id for the day, so a resend updates rather than doubles. */
    externalId: text(),
    keyId: uuid(),
    /** Including tax. */
    gross: numeric({ precision: 14, scale: 2 }).notNull(),
    tax: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    cash: numeric({ precision: 14, scale: 2 }),
    card: numeric({ precision: 14, scale: 2 }),
    other: numeric({ precision: 14, scale: 2 }),
    transactions: integer(),
    currency: char({ length: 3 }).notNull(),
    notes: text(),
    ledgerEntryId: uuid(),
    /** Why it could not be posted to the books, in our own words. */
    postingError: text(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('daily_sales_tenant_id_id_key').on(table.tenantId, table.id),
    uniqueIndex('daily_sales_external_key')
      .on(table.tenantId, table.keyId, table.externalId)
      .where(sql`${table.externalId} is not null`),
    index('daily_sales_date_idx')
      .on(table.tenantId, table.businessDate.desc())
      .where(sql`${table.deletedAt} is null`),
    foreignKey({
      columns: [table.tenantId, table.keyId],
      foreignColumns: [webhookKeys.tenantId, webhookKeys.id],
      name: 'daily_sales_key_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.ledgerEntryId],
      foreignColumns: [ledgerEntries.tenantId, ledgerEntries.id],
      name: 'daily_sales_ledger_entry_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'daily_sales_created_by_fk',
    }),
    check('daily_sales_source', sql`${table.source} in ('webhook', 'manual')`),
    check(
      'daily_sales_amounts',
      sql`${table.gross} >= 0 and ${table.tax} >= 0 and ${table.tax} <= ${table.gross}`,
    ),
    check(
      'daily_sales_split',
      sql`coalesce(${table.cash}, 0) >= 0 and coalesce(${table.card}, 0) >= 0 and coalesce(${table.other}, 0) >= 0`,
    ),
    check('daily_sales_location_length', sql`char_length(${table.location}) <= 80`),
  ],
);

/**
 * Two records someone marked "not the same" in Find and merge duplicates (ADR-117), so the pair
 * is not offered again. The pair is stored in id order.
 */
export const duplicateDismissals = pgTable(
  'duplicate_dismissals',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** contact | organization */
    kind: text().notNull(),
    firstId: uuid().notNull(),
    secondId: uuid().notNull(),
    dismissedBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('duplicate_dismissals_pair_key').on(
      table.tenantId,
      table.kind,
      table.firstId,
      table.secondId,
    ),
    foreignKey({
      columns: [table.tenantId, table.dismissedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'duplicate_dismissals_dismissed_by_fk',
    }),
    check('duplicate_dismissals_kind', sql`${table.kind} in ('contact', 'organization')`),
    check('duplicate_dismissals_order', sql`${table.firstId} < ${table.secondId}`),
  ],
);
