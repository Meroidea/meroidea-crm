import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { contacts } from './crm';
import { invoices } from './finance';
import { opportunities } from './sales';
import { tenantMemberships, tenants } from './tenancy';

/**
 * Quotes (ADR-116): a price offered to a customer before the work, linked to the person and, if
 * it is for one deal, the opportunity. The customer accepts or declines it through the client
 * portal; only the privileged connection in `src/modules/portal/public.ts` records that, so a
 * staff member cannot mark a quote accepted on the customer's behalf.
 */
export const quoteStatus = pgEnum('quote_status', [
  'draft',
  'sent',
  'accepted',
  'declined',
  'withdrawn',
]);

export const quotes = pgTable(
  'quotes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** Counts up per workspace; shown as Q-0001. */
    number: integer().notNull(),
    status: quoteStatus().notNull().default('draft'),
    contactId: uuid().notNull(),
    /** The deal it prices, if any; it must be the same person's. */
    opportunityId: uuid(),
    /** Who looks after it; record scope (own / team / all) follows this person. */
    ownerUserId: uuid(),
    /** What the quote is for, as the customer reads it. */
    title: text().notNull(),
    customerName: text().notNull(),
    customerEmail: text(),
    fromDetails: text(),
    issueDate: date({ mode: 'string' }).notNull(),
    validUntil: date({ mode: 'string' }).notNull(),
    notes: text(),
    taxRate: numeric({ precision: 5, scale: 2 }).notNull().default('0'),
    subtotal: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    taxTotal: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    currency: char({ length: 3 }).notNull(),
    sentAt: timestamp({ withTimezone: true }),
    sentBy: uuid(),
    /** Set only by the customer's decision in the portal (privileged connection). */
    decidedAt: timestamp({ withTimezone: true }),
    /** The name the customer typed when accepting or declining. */
    decisionName: text(),
    /** The customer's reason for declining, if they gave one. */
    decisionNote: text(),
    /** The invoice raised from this quote once accepted. */
    invoiceId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('quotes_tenant_id_id_key').on(table.tenantId, table.id),
    unique('quotes_tenant_number_key').on(table.tenantId, table.number),
    index('quotes_contact_idx')
      .on(table.tenantId, table.contactId)
      .where(sql`${table.deletedAt} is null`),
    index('quotes_opportunity_idx')
      .on(table.tenantId, table.opportunityId)
      .where(sql`${table.opportunityId} is not null and ${table.deletedAt} is null`),
    index('quotes_status_idx')
      .on(table.tenantId, table.status, table.validUntil)
      .where(sql`${table.deletedAt} is null`),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
      name: 'quotes_tenant_contact_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityId],
      foreignColumns: [opportunities.tenantId, opportunities.id],
      name: 'quotes_tenant_opportunity_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.ownerUserId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'quotes_tenant_owner_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.sentBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'quotes_tenant_sent_by_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
      name: 'quotes_tenant_invoice_fk',
    }),
    check('quotes_valid_after_issue', sql`${table.validUntil} >= ${table.issueDate}`),
    check('quotes_tax_rate_range', sql`${table.taxRate} >= 0 and ${table.taxRate} <= 100`),
    check('quotes_title_length', sql`char_length(${table.title}) between 1 and 200`),
    check(
      'quotes_decision_shape',
      sql`(${table.status} in ('accepted', 'declined')) = (${table.decidedAt} is not null)`,
    ),
  ],
);

export const quoteLines = pgTable(
  'quote_lines',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    quoteId: uuid().notNull(),
    description: text().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric({ precision: 14, scale: 2 }).notNull(),
    lineTotal: numeric({ precision: 14, scale: 2 }).notNull(),
    position: integer().notNull().default(0),
  },
  (table) => [
    index('quote_lines_quote_idx').on(table.tenantId, table.quoteId, table.position),
    foreignKey({
      columns: [table.tenantId, table.quoteId],
      foreignColumns: [quotes.tenantId, quotes.id],
      name: 'quote_lines_tenant_quote_fk',
    }).onDelete('cascade'),
    check('quote_lines_quantity_positive', sql`${table.quantity} > 0`),
    check('quote_lines_price_not_negative', sql`${table.unitPrice} >= 0`),
  ],
);

/**
 * A client portal link (ADR-116): the customer sees their own opportunities, project progress,
 * quotes and requested documents without an account. Only the link's sha256 is stored, and
 * sessions are never granted the column. A link can be narrowed to one opportunity.
 */
export const portalLinks = pgTable(
  'portal_links',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid().notNull(),
    /** Shows only this opportunity (and its project and quotes) when set. */
    opportunityId: uuid(),
    tokenHash: text().notNull().unique('portal_links_token_hash_key'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Whether the link went to the customer by email (else it was copied by the sender). */
    emailed: boolean().notNull().default(false),
    lastViewedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid(),
    createdBy: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('portal_links_tenant_id_id_key').on(table.tenantId, table.id),
    index('portal_links_contact_idx').on(table.tenantId, table.contactId),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id],
      name: 'portal_links_tenant_contact_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.opportunityId],
      foreignColumns: [opportunities.tenantId, opportunities.id],
      name: 'portal_links_tenant_opportunity_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.createdBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'portal_links_tenant_created_by_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.revokedBy],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'portal_links_tenant_revoked_by_fk',
    }),
  ],
);
