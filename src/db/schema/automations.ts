import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantMemberships, tenants } from './tenancy';

/**
 * Automations (ADR-114): "when this happens, do these things". One trigger per rule, so the
 * trigger and its conditions live on the rule itself; the steps are `automation_actions`.
 */
export const automations = pgTable(
  'automations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    /** One of TRIGGERS in src/modules/automations/catalog.ts. */
    trigger: text().notNull(),
    /** Narrows the trigger, e.g. { pipelineId, toStageId, toCategory }. Checked by Zod. */
    conditions: jsonb().notNull().default({}),
    isActive: boolean().notNull().default(true),
    /**
     * The steps run with this person's permissions as they stand at run time: the last person
     * to save the rule. Deactivated or without a permission, the step fails and is logged.
     */
    runAsUserId: uuid().notNull(),
    /**
     * When it was last switched on. A rule that counts days only looks from here on, so switching
     * one on never chases months of old records at once (ADR-148).
     */
    activeSince: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('automations_tenant_id_id_key').on(table.tenantId, table.id),
    index('automations_trigger_idx')
      .on(table.tenantId, table.trigger)
      .where(sql`${table.deletedAt} is null and ${table.isActive}`),
    check(
      'automations_trigger_known',
      sql`${table.trigger} in ('contact.created', 'contact.birthday', 'opportunity.stage_changed', 'opportunity.stale', 'quote.unanswered', 'quote.accepted', 'invoice.overdue', 'invoice.paid', 'task.overdue', 'ticket.created', 'review.received', 'leave.requested', 'inventory.low_stock', 'schedule')`,
    ),
    check('automations_conditions_object', sql`jsonb_typeof(${table.conditions}) = 'object'`),
    foreignKey({
      columns: [table.tenantId, table.runAsUserId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'automations_tenant_run_as_fk',
    }),
  ],
);

/** One step of an automation, run in `position` order. */
export const automationActions = pgTable(
  'automation_actions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    automationId: uuid().notNull(),
    position: integer().notNull(),
    /** One of ACTION_TYPES in src/modules/automations/catalog.ts. */
    type: text().notNull(),
    /** The step's settings, checked by Zod for its type. */
    config: jsonb().notNull().default({}),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('automation_actions_tenant_id_id_key').on(table.tenantId, table.id),
    unique('automation_actions_position_key').on(table.automationId, table.position),
    check(
      'automation_actions_type_known',
      sql`${table.type} in ('send_email', 'remind_invoice', 'create_task', 'create_project', 'notify', 'send_summary', 'draft_purchase_order', 'wait')`,
    ),
    check('automation_actions_config_object', sql`jsonb_typeof(${table.config}) = 'object'`),
    foreignKey({
      columns: [table.tenantId, table.automationId],
      foreignColumns: [automations.tenantId, automations.id],
      name: 'automation_actions_tenant_automation_fk',
    }).onDelete('cascade'),
  ],
);

/**
 * Something that happened, written only by database triggers on the real change (a stage move,
 * stock crossing its reorder level) or by the stale sweep, never by a session: an event cannot
 * be made up. Ids only, never names or what a customer wrote.
 */
export const automationEvents = pgTable(
  'automation_events',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    type: text().notNull(),
    /** opportunity | inventory_item | contact | quote | invoice | task | ticket | review | leave_request | automation */
    subjectType: text().notNull(),
    subjectId: uuid().notNull(),
    payload: jsonb().notNull().default({}),
    /** One event per real occurrence, however often a sweep looks. */
    dedupeKey: text().notNull(),
    /** Who made the change, when a person did. */
    actorUserId: uuid(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Set while a runner works on it, so two runners never both do. */
    claimedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    processedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('automation_events_tenant_id_id_key').on(table.tenantId, table.id),
    unique('automation_events_dedupe_key').on(table.tenantId, table.dedupeKey),
    index('automation_events_pending_idx')
      .on(table.tenantId, table.occurredAt)
      .where(sql`${table.processedAt} is null`),
  ],
);

/** What one automation did for one event: the workflow log. */
export const automationRuns = pgTable(
  'automation_runs',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    automationId: uuid().notNull(),
    eventId: uuid().notNull(),
    /** running | waiting | needs_approval, then succeeded | failed | partial | skipped */
    status: text().notNull(),
    /** [{ actionId, type, status, message, recordType, recordId }] — ids and our own words only. */
    steps: jsonb().notNull().default([]),
    /** The steps still to do, as they were when it started: [{ id, type, config }] (ADR-148). */
    pending: jsonb().notNull().default([]),
    /** When a waiting run goes on; otherwise when it was taken up, or its email was ready to check. */
    resumeAt: timestamp({ withTimezone: true }),
    /** The person approving its email, while it is being sent. */
    claimedBy: uuid(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('automation_runs_tenant_id_id_key').on(table.tenantId, table.id),
    unique('automation_runs_once_key').on(table.automationId, table.eventId),
    index('automation_runs_recent_idx').on(
      table.tenantId,
      table.automationId,
      table.startedAt.desc(),
    ),
    check(
      'automation_runs_status_known',
      sql`${table.status} in ('running', 'waiting', 'needs_approval', 'succeeded', 'failed', 'partial', 'skipped')`,
    ),
    index('automation_runs_open_idx')
      .on(table.tenantId, table.status, table.resumeAt)
      .where(sql`${table.finishedAt} is null`),
    check('automation_runs_pending_array', sql`jsonb_typeof(${table.pending}) = 'array'`),
    foreignKey({
      columns: [table.tenantId, table.automationId],
      foreignColumns: [automations.tenantId, automations.id],
      name: 'automation_runs_tenant_automation_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.eventId],
      foreignColumns: [automationEvents.tenantId, automationEvents.id],
      name: 'automation_runs_tenant_event_fk',
    }),
  ],
);
