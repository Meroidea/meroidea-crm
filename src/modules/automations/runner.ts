import 'server-only';

import { and, asc, eq, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';

import {
  automationActions,
  automationEvents,
  automationRuns,
  automations,
  tenants,
} from '@/db/schema';
import { addDaysToDate, zonedDateTimeToInstant, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import {
  closedToBackgroundWork,
  hasFeature,
  loadTenantContext,
  type TenantContext,
} from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { filterActiveMemberIds, listMemberIdsInRole } from '@/modules/members/queries';
import { sendNotices } from '@/modules/notifications/service';
import { loadPipelineConfig } from '@/modules/pipelines/queries';
import { startProjectForOpportunity } from '@/modules/projects/service';
import { draftReorder } from '@/modules/purchasing/service';
import { createTask } from '@/modules/tasks/service';

import {
  ACTION_FEATURE,
  APPROVAL_DAYS,
  fillTemplate,
  MAX_PROJECT_TASKS,
  TIMED_TRIGGERS,
  TRIGGER_FEATURE,
  type ActionType,
  type Trigger,
} from './catalog';
import { isEmailStep, prepareEmail, sendPrepared } from './emails';
import {
  conditionsSchemaFor,
  createProjectConfigSchema,
  createTaskConfigSchema,
  notifyConfigSchema,
  summaryConfigSchema,
  waitConfigSchema,
  type CreateProjectConfig,
} from './schemas';
import { loadSubject, type Subject } from './subjects';
import { businessSummary } from './summary';

/**
 * Runs automations for the events their triggers recorded (ADR-114, ADR-148). Events, rules and the log
 * are bookkeeping across one business, read and written with the privileged client, like the
 * alert sweep; every step itself runs through the module's own service as the person the rule
 * runs as, under RLS, with their permissions as they stand now.
 */

/** Events handled per call: a busy business catches up over the next calls. */
const BATCH = 50;
/** A claim older than this was a runner that died; the event is tried again. */
const CLAIM_TIMEOUT_MINUTES = 10;
const MAX_ATTEMPTS = 5;
/** How long the log is kept. */
const KEEP_DAYS = 90;

export type StepStatus = 'done' | 'skipped' | 'failed';
export type StepResult = {
  actionId: string;
  type: ActionType;
  status: StepStatus;
  message: string;
  recordType?: 'task' | 'project' | 'purchase_order' | 'notification' | 'email';
  recordId?: string;
};

type EventRow = typeof automationEvents.$inferSelect;
type RuleRow = typeof automations.$inferSelect;
type Step = { id: string; type: string; config: unknown };

const id = (value: unknown) => (typeof value === 'string' ? value : null);

/** Whether a rule's conditions match what happened. Pure, so it is unit tested. */
export function conditionsMatch(
  trigger: Trigger,
  rawConditions: unknown,
  payload: Record<string, unknown>,
): boolean {
  const parsed = conditionsSchemaFor(trigger).safeParse(rawConditions ?? {});
  if (!parsed.success) return false;
  const conditions = parsed.data;
  const same = (wanted: string | null | undefined, actual: unknown) =>
    !wanted || wanted === id(actual);
  switch (trigger) {
    case 'opportunity.stage_changed':
      return (
        same(conditions.pipelineId, payload.pipelineId) &&
        same(conditions.toStageId, payload.toStageId) &&
        same(conditions.toCategory, payload.status)
      );
    case 'opportunity.stale':
      return (
        same(conditions.pipelineId, payload.pipelineId) && same(conditions.stageId, payload.stageId)
      );
    case 'inventory.low_stock':
      return same(conditions.categoryId, payload.categoryId);
    case 'contact.created':
      return same(conditions.sourceId, payload.sourceId);
    case 'ticket.created':
      return same(conditions.priority, payload.priority);
    case 'review.received': {
      const rating = Number(payload.rating);
      return rating >= (conditions.minRating ?? 1) && rating <= (conditions.maxRating ?? 5);
    }
    default:
      // The rest have nothing to narrow, or the clock already looked (app.automation_emit_due).
      return true;
  }
}

/** The overall result from the steps' results. */
export function runStatus(all: StepResult[]): 'succeeded' | 'failed' | 'partial' | 'skipped' {
  // A wait does nothing by itself.
  const steps = all.filter((step) => step.type !== 'wait');
  if (steps.length === 0 || steps.every((step) => step.status === 'skipped')) return 'skipped';
  if (steps.every((step) => step.status !== 'failed')) return 'succeeded';
  return steps.some((step) => step.status === 'done') ? 'partial' : 'failed';
}

/** Our own words for why a step failed; never a driver message (it can echo personal data). */
function failureMessage(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'FORBIDDEN')
      return 'The person this automation runs as is not allowed to do this.';
    if (error.code === 'NOT_FOUND')
      return 'The record was not found, or is out of reach for this automation.';
    return error.message.slice(0, 200);
  }
  return 'Something went wrong. Nothing more was done for this step.';
}

/**
 * The project's tasks: the entered stage's checklist first (when the rule asks for it), then the
 * rule's own list, without repeats.
 */
async function projectTasks(
  ctx: TenantContext,
  config: CreateProjectConfig,
  event: EventRow,
  subject: Subject,
): Promise<string[]> {
  const fromChecklist: string[] = [];
  const stageId =
    id(event.payload && (event.payload as Record<string, unknown>).toStageId) ?? subject.stageId;
  if (config.stageChecklist && subject.pipelineId && stageId) {
    const pipelineId = subject.pipelineId;
    const pipeline = await withRls(ctx, (tx) => loadPipelineConfig(tx, ctx, pipelineId));
    const stage = pipeline.stages.find((candidate) => candidate.id === stageId);
    stage?.checklist.forEach((item) => fromChecklist.push(item.label.trim().slice(0, 200)));
  }
  const seen = new Set<string>();
  return [...fromChecklist, ...config.tasks]
    .filter((title) => {
      const key = title.toLowerCase();
      if (!title || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_PROJECT_TASKS);
}

/** The people a notice or summary goes to: active members only. */
async function recipientsOf(
  ctx: TenantContext,
  config: { to: string; userIds: string[]; roleId: string | null },
  ownerUserId: string | null,
): Promise<string[]> {
  const wanted =
    config.to === 'owner'
      ? ownerUserId
        ? [ownerUserId]
        : []
      : config.to === 'run_as'
        ? [ctx.userId]
        : config.to === 'users'
          ? config.userIds
          : config.roleId
            ? await listMemberIdsInRole(ctx, config.roleId)
            : [];
  return filterActiveMemberIds(ctx, [...new Set(wanted)]);
}

const notified = (count: number) => `Notified ${count} ${count === 1 ? 'person' : 'people'}.`;

async function runStep(
  ctx: TenantContext,
  automation: Pick<RuleRow, 'id' | 'name'>,
  runId: string,
  action: Step,
  event: EventRow,
  subject: Subject,
): Promise<Omit<StepResult, 'actionId' | 'type'>> {
  const type = action.type as ActionType;
  const feature = ACTION_FEATURE[type];
  if (feature && !hasFeature(ctx, feature)) {
    return { status: 'skipped', message: 'This feature is switched off for the business.' };
  }
  const today = zonedToday(ctx.tenant.timezone);
  const values = { name: subject.name, stage: subject.stage };

  if (type === 'create_task') {
    const config = createTaskConfigSchema.parse(action.config);
    const assignee =
      config.assignTo === 'owner'
        ? subject.ownerUserId
        : config.assignTo === 'user'
          ? config.userId
          : ctx.userId;
    if (!assignee) return { status: 'failed', message: 'The record has no owner to give it to.' };
    const [active] = await filterActiveMemberIds(ctx, [assignee]);
    if (!active)
      return { status: 'failed', message: 'The person to give it to is no longer active.' };
    const task = await createTask(ctx, {
      title: fillTemplate(config.title, values).slice(0, 200),
      type: 'follow_up',
      priority: config.priority,
      dueDate: addDaysToDate(today, config.dueInDays),
      assignedTo: active,
      ...(subject.opportunityId ? { opportunityId: subject.opportunityId } : {}),
      ...(subject.contactId && !subject.opportunityId ? { contactId: subject.contactId } : {}),
    });
    return { status: 'done', message: 'Created a task.', recordType: 'task', recordId: task.id };
  }

  if (type === 'create_project') {
    if (event.subjectType !== 'opportunity') {
      return { status: 'skipped', message: 'Only an opportunity can start a project.' };
    }
    const config = createProjectConfigSchema.parse(action.config);
    const [lead] = subject.ownerUserId
      ? await filterActiveMemberIds(ctx, [subject.ownerUserId])
      : [];
    const project = await startProjectForOpportunity(ctx, {
      opportunityId: subject.id,
      name: fillTemplate(config.name, values).slice(0, 200),
      leadUserId: lead ?? null,
      dueOn: config.dueInDays ? addDaysToDate(today, config.dueInDays) : null,
      tasks: await projectTasks(ctx, config, event, subject),
      automationId: automation.id,
    });
    return project.existed
      ? {
          status: 'skipped',
          message: 'This opportunity already has a project.',
          recordType: 'project',
          recordId: project.id,
        }
      : {
          status: 'done',
          message: `Started a project with ${config.tasks.length} task${config.tasks.length === 1 ? '' : 's'}.`,
          recordType: 'project',
          recordId: project.id,
        };
  }

  if (type === 'notify') {
    const config = notifyConfigSchema.parse(action.config);
    const people = await recipientsOf(ctx, config, subject.ownerUserId);
    if (people.length === 0) return { status: 'failed', message: 'Nobody active to notify.' };
    const title = fillTemplate(config.message, values).slice(0, 200);
    await sendNotices(
      ctx,
      people.map((userId) => ({
        userId,
        type: 'automation',
        title,
        url: subject.url,
        // Retrying the same run never notifies twice.
        dedupeKey: `automation:${runId}:${action.id}:${userId}`,
        email: config.email,
      })),
    );
    return {
      status: 'done',
      message: notified(people.length),
      recordType: 'notification',
    };
  }

  if (type === 'send_summary') {
    const config = summaryConfigSchema.parse(action.config);
    const people = await recipientsOf(ctx, config, null);
    if (people.length === 0) return { status: 'failed', message: 'Nobody active to notify.' };
    // Each person's summary is read with their own permissions, never the rule's.
    const notices = [];
    for (const userId of people) {
      const reader =
        userId === ctx.userId
          ? ctx
          : await loadTenantContext({ sub: userId, role: 'authenticated' }, ctx.tenantId);
      if (!reader || reader.tenantId !== ctx.tenantId || closedToBackgroundWork(reader)) continue;
      const lines = await businessSummary(reader);
      notices.push({
        userId,
        type: 'automation' as const,
        title: automation.name,
        body: lines.length ? `${lines.join('. ')}.` : 'Nothing needs your attention. All clear.',
        url: subject.url,
        dedupeKey: `automation:${runId}:${action.id}:${userId}`,
        email: config.email,
      });
    }
    await sendNotices(ctx, notices);
    return { status: 'done', message: notified(notices.length), recordType: 'notification' };
  }

  if (isEmailStep(type)) {
    const email = await prepareEmail(ctx, action, subject);
    await sendPrepared(ctx, action, subject, email);
    return { status: 'done', message: 'Sent the email.', recordType: 'email' };
  }

  // draft_purchase_order
  if (event.subjectType !== 'inventory_item') {
    return { status: 'skipped', message: 'Only a stock item can be reordered.' };
  }
  if (!subject.supplierItemId) {
    return {
      status: 'failed',
      message: 'Link this item to a supplier’s price list to reorder it.',
    };
  }
  if (!subject.reorderQuantity || Number(subject.reorderQuantity) <= 0) {
    return { status: 'failed', message: 'Set how much to reorder on this item.' };
  }
  const order = await draftReorder(ctx, {
    supplierItemId: subject.supplierItemId,
    quantity: subject.reorderQuantity,
    inventoryItemId: subject.id,
    automationId: automation.id,
  });
  const number = `PO-${String(order.number).padStart(4, '0')}`;
  return order.added
    ? {
        status: 'done',
        message: `Added to draft order ${number}.`,
        recordType: 'purchase_order',
        recordId: order.id,
      }
    : {
        status: 'skipped',
        message: `Already on draft order ${number}.`,
        recordType: 'purchase_order',
        recordId: order.id,
      };
}

/** When a wait is over: the same hours later, or 9am after that many days. */
export function waitUntil(timezone: string, raw: unknown, now = new Date()): Date {
  const wait = waitConfigSchema.parse(raw);
  return wait.unit === 'hours'
    ? new Date(now.getTime() + wait.amount * 3_600_000)
    : zonedDateTimeToInstant(
        timezone,
        addDaysToDate(zonedToday(timezone, now), wait.amount),
        '09:00',
      );
}

const asksFirst = (action: Step) =>
  isEmailStep(action.type) && (action.config as { askFirst?: unknown } | null)?.askFirst !== false;

/** Runs one rule for one event, once. */
async function runAutomation(automation: RuleRow, actions: Step[], event: EventRow): Promise<void> {
  const db = adminDb();
  // The run row is the claim: the unique (automation, event) key means a rule acts once per event.
  const [run] = await db
    .insert(automationRuns)
    .values({
      tenantId: event.tenantId,
      automationId: automation.id,
      eventId: event.id,
      status: 'running',
    })
    .onConflictDoNothing()
    .returning({ id: automationRuns.id });
  // Taken before: it is done, waiting, or died part-way (closeInterruptedRuns says so).
  if (!run) return;
  await carryOut(run.id, automation, actions, event, []);
}

/**
 * Does the steps in order and records what each did. Stops early, keeping the rest for later, at a
 * wait or at an email someone must approve first. Never throws.
 */
async function carryOut(
  runId: string,
  automation: RuleRow,
  actions: Step[],
  event: EventRow,
  before: StepResult[],
): Promise<void> {
  const resumed = before.length > 0;
  const steps = [...before];
  const save = (values: Partial<typeof automationRuns.$inferInsert>) =>
    adminDb()
      .update(automationRuns)
      .set({ steps, ...values })
      .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, 'running')));
  const stop = (status: StepStatus, message: string) => {
    steps.push({ actionId: '', type: 'check' as ActionType, status, message });
    return save({ status: runStatus(steps), pending: [], finishedAt: new Date() });
  };

  const ctx = await loadTenantContext(
    { sub: automation.runAsUserId, role: 'authenticated' },
    event.tenantId,
  ).catch(() => null);
  if (!ctx || ctx.tenantId !== event.tenantId || ctx.ageStatus === 'under_age') {
    await stop('failed', 'The person this automation runs as no longer has access.');
    return;
  }
  const feature = TRIGGER_FEATURE[automation.trigger as Trigger];
  if (!hasFeature(ctx, 'automations') || !hasFeature(ctx, feature)) {
    await stop('skipped', 'This feature is switched off.');
    return;
  }

  let subject: Subject;
  try {
    subject = await loadSubject(ctx, event, { resumed, ruleName: automation.name });
  } catch (error) {
    await stop('failed', failureMessage(error));
    return;
  }
  if (subject.settled) {
    await stop('skipped', `No longer needed. ${subject.settled}`);
    return;
  }

  for (const [index, action] of actions.entries()) {
    const type = action.type as ActionType;
    try {
      if (type === 'wait') {
        const resumeAt = waitUntil(ctx.tenant.timezone, action.config);
        steps.push({
          actionId: action.id,
          type,
          status: 'done',
          message: `Waiting until ${formatDateTime(ctx, resumeAt)}.`,
        });
        await save({ status: 'waiting', resumeAt, pending: actions.slice(index + 1) });
        return;
      }
      if (asksFirst(action)) {
        const needs = ACTION_FEATURE[type];
        if (!needs || hasFeature(ctx, needs)) {
          // Only ask about an email that could go: no address, or no consent, fails here instead.
          await prepareEmail(ctx, action, subject);
          await askForApproval(ctx);
          await save({
            status: 'needs_approval',
            resumeAt: new Date(),
            pending: actions.slice(index),
          });
          return;
        }
      }
      const result = await runStep(ctx, automation, runId, action, event, subject);
      steps.push({ actionId: action.id, type, ...result });
    } catch (error) {
      steps.push({ actionId: action.id, type, status: 'failed', message: failureMessage(error) });
    }
  }
  await save({ status: runStatus(steps), pending: [], finishedAt: new Date() });
}

/** Tells the person it runs as that an email needs their OK: once while any is waiting, not each. */
async function askForApproval(ctx: TenantContext): Promise<void> {
  const [waiting] = await adminDb()
    .select({ id: automationRuns.id })
    .from(automationRuns)
    .innerJoin(automations, eq(automations.id, automationRuns.automationId))
    .where(
      and(
        eq(automationRuns.tenantId, ctx.tenantId),
        eq(automationRuns.status, 'needs_approval'),
        eq(automations.runAsUserId, ctx.userId),
      ),
    )
    .limit(1);
  if (waiting) return;
  await sendNotices(ctx, [
    {
      userId: ctx.userId,
      type: 'automation_approval',
      title: 'An automation has prepared an email. Check it before it goes.',
      url: '/automations',
      email: true,
    },
  ]);
}

/** Runs whose wait is over, or whose email was just approved, go on from where they stopped. */
export async function resumeWaitingRuns(tenantId: string | null = null): Promise<number> {
  const db = adminDb();
  const due = await db
    .update(automationRuns)
    .set({ status: 'running', resumeAt: sql`now()` })
    .where(
      inArray(
        automationRuns.id,
        db
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .innerJoin(tenants, eq(tenants.id, automationRuns.tenantId))
          .where(
            and(
              eq(automationRuns.status, 'waiting'),
              lt(automationRuns.resumeAt, sql`now() + interval '1 second'`),
              inArray(tenants.status, [...OPEN_TENANT_STATUSES]),
              tenantId ? eq(automationRuns.tenantId, tenantId) : undefined,
            ),
          )
          .orderBy(asc(automationRuns.resumeAt))
          .limit(BATCH)
          .for('update', { of: automationRuns, skipLocked: true }),
      ),
    )
    .returning();
  for (const run of due) {
    const [found] = await db
      .select({ automation: automations, event: automationEvents })
      .from(automations)
      .innerJoin(automationEvents, eq(automationEvents.id, run.eventId))
      .where(eq(automations.id, run.automationId))
      .limit(1);
    const done = (run.steps ?? []) as StepResult[];
    if (!found || !found.automation.isActive || found.automation.deletedAt) {
      await db
        .update(automationRuns)
        .set({
          status: runStatus(done),
          pending: [],
          finishedAt: new Date(),
          steps: [
            ...done,
            { type: 'check', status: 'skipped', message: 'The automation was switched off.' },
          ],
        })
        .where(eq(automationRuns.id, run.id));
      continue;
    }
    await carryOut(run.id, found.automation, run.pending as Step[], found.event, done);
  }
  return due.length;
}

/** A run whose process died says so and is not redone; an email nobody approved is let go. */
async function closeInterruptedRuns(tenantId: string | null): Promise<void> {
  const db = adminDb();
  const mine = tenantId ? eq(automationRuns.tenantId, tenantId) : undefined;
  const add = (status: StepStatus, message: string) =>
    sql`${automationRuns.steps} || ${JSON.stringify([{ type: 'check', status, message }])}::jsonb`;
  await db
    .update(automationRuns)
    .set({
      status: 'failed',
      pending: [],
      finishedAt: new Date(),
      steps: add('failed', 'Interrupted. Check what it had already done.'),
    })
    .where(
      and(
        eq(automationRuns.status, 'running'),
        sql`coalesce(${automationRuns.resumeAt}, ${automationRuns.startedAt}) < now() - make_interval(mins => ${CLAIM_TIMEOUT_MINUTES})`,
        mine,
      ),
    );
  await db
    .update(automationRuns)
    .set({
      status: 'skipped',
      pending: [],
      finishedAt: new Date(),
      steps: add('skipped', `Nobody approved the email within ${APPROVAL_DAYS} days.`),
    })
    .where(
      and(
        eq(automationRuns.status, 'needs_approval'),
        sql`${automationRuns.resumeAt} < now() - make_interval(days => ${APPROVAL_DAYS})`,
        mine,
      ),
    );
}

/** Claims waiting events, oldest first, so two runners never work on the same one. */
async function claimEvents(tenantId: string | null): Promise<EventRow[]> {
  const db = adminDb();
  const stale = sql`now() - make_interval(mins => ${CLAIM_TIMEOUT_MINUTES})`;
  return db
    .update(automationEvents)
    .set({ claimedAt: sql`now()`, attempts: sql`${automationEvents.attempts} + 1` })
    .where(
      inArray(
        automationEvents.id,
        db
          .select({ id: automationEvents.id })
          .from(automationEvents)
          .where(
            and(
              isNull(automationEvents.processedAt),
              or(isNull(automationEvents.claimedAt), lt(automationEvents.claimedAt, stale)),
              lt(automationEvents.attempts, MAX_ATTEMPTS),
              tenantId ? eq(automationEvents.tenantId, tenantId) : undefined,
            ),
          )
          .orderBy(asc(automationEvents.occurredAt))
          .limit(BATCH)
          .for('update', { skipLocked: true }),
      ),
    )
    .returning();
}

/** Handles waiting events, for one business or all of them. Returns how many were handled. */
export async function processAutomationEvents(tenantId: string | null = null): Promise<number> {
  const db = adminDb();
  await closeInterruptedRuns(tenantId);
  const resumed = await resumeWaitingRuns(tenantId);
  const events = await claimEvents(tenantId);
  if (events.length === 0) return resumed;

  const tenantIds = [...new Set(events.map((event) => event.tenantId))];
  const open = new Set(
    (
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(
          and(inArray(tenants.id, tenantIds), inArray(tenants.status, [...OPEN_TENANT_STATUSES])),
        )
    ).map((row) => row.id),
  );
  const rules = await db
    .select()
    .from(automations)
    .where(
      and(
        inArray(automations.tenantId, tenantIds),
        eq(automations.isActive, true),
        isNull(automations.deletedAt),
      ),
    );
  const steps = rules.length
    ? await db
        .select({
          id: automationActions.id,
          automationId: automationActions.automationId,
          type: automationActions.type,
          config: automationActions.config,
        })
        .from(automationActions)
        .where(
          inArray(
            automationActions.automationId,
            rules.map((rule) => rule.id),
          ),
        )
        .orderBy(asc(automationActions.position))
    : [];

  for (const event of events) {
    try {
      if (open.has(event.tenantId)) {
        const matching = rules.filter(
          (rule) =>
            rule.tenantId === event.tenantId &&
            rule.trigger === event.type &&
            // An event the clock found is for the one rule whose days it counted.
            ((event.payload as Record<string, unknown>).automationId ?? rule.id) === rule.id &&
            conditionsMatch(
              rule.trigger as Trigger,
              rule.conditions,
              event.payload as Record<string, unknown>,
            ),
        );
        for (const rule of matching) {
          await runAutomation(
            rule,
            steps.filter((step) => step.automationId === rule.id),
            event,
          );
        }
      }
      await db
        .update(automationEvents)
        .set({ processedAt: new Date() })
        .where(eq(automationEvents.id, event.id));
    } catch (error) {
      // Left unprocessed: the next runner tries again, up to MAX_ATTEMPTS.
      console.error('[automations] event failed', {
        name: error instanceof Error ? error.name : typeof error,
      });
    }
  }
  return events.length + resumed;
}

/** After a person's change is sent back: run what it started, if anything is waiting. */
export async function runPendingAutomations(tenantId: string): Promise<void> {
  const db = adminDb();
  const [[event], [run]] = await Promise.all([
    db
      .select({ id: automationEvents.id })
      .from(automationEvents)
      .where(
        and(
          eq(automationEvents.tenantId, tenantId),
          isNull(automationEvents.processedAt),
          lt(automationEvents.attempts, MAX_ATTEMPTS),
        ),
      )
      .limit(1),
    db
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(
        and(
          eq(automationRuns.tenantId, tenantId),
          eq(automationRuns.status, 'waiting'),
          lt(automationRuns.resumeAt, sql`now() + interval '1 second'`),
        ),
      )
      .limit(1),
  ]);
  if (!event && !run) return;
  await processAutomationEvents(tenantId);
}

/** Finds opportunities that have gone quiet, for rules that watch for it. */
export async function emitStaleEvents(tenantId: string): Promise<number> {
  const rows = (await adminDb().execute(
    sql`select app.automation_emit_stale(${tenantId}::uuid) as added`,
  )) as unknown as { added: number }[];
  return rows[0]?.added ?? 0;
}

/** Finds what the clock starts: schedules, birthdays, and records that reached a rule's days. */
export async function emitDueEvents(tenantId: string, now: Date | null = null): Promise<number> {
  const rows = (await adminDb().execute(
    sql`select app.automation_emit_due(${tenantId}::uuid, coalesce(${now?.toISOString() ?? null}::timestamptz, now())) as added`,
  )) as unknown as { added: number }[];
  return rows[0]?.added ?? 0;
}

/** Stops starting new work this long into a scheduled run; the next run carries on. */
const SCHEDULED_RUN_MS = 45_000;

/** The scheduler's run, hourly: everything the clock starts, then everything waiting. */
export async function runAllAutomations(): Promise<{ found: number; handled: number }> {
  const stopAt = Date.now() + SCHEDULED_RUN_MS;
  const db = adminDb();
  const businesses = await db
    .selectDistinct({ id: automations.tenantId })
    .from(automations)
    .innerJoin(tenants, eq(tenants.id, automations.tenantId))
    .where(
      and(
        inArray(automations.trigger, ['opportunity.stale', ...TIMED_TRIGGERS]),
        eq(automations.isActive, true),
        isNull(automations.deletedAt),
        inArray(tenants.status, [...OPEN_TENANT_STATUSES]),
      ),
    );
  let found = 0;
  for (const business of businesses) {
    try {
      found += (await emitStaleEvents(business.id)) + (await emitDueEvents(business.id));
    } catch (error) {
      // One business's trouble never holds up the others.
      console.error('[automations] sweep failed', {
        name: error instanceof Error ? error.name : typeof error,
      });
    }
  }
  let handled = 0;
  while (Date.now() < stopAt) {
    const count = await processAutomationEvents();
    handled += count;
    if (count === 0) break;
  }
  await pruneLog();
  return { found, handled };
}

/** The log is kept for 90 days: older runs, then the events they answered. */
async function pruneLog(): Promise<void> {
  const cutoff = sql`now() - make_interval(days => ${KEEP_DAYS})`;
  const db = adminDb();
  // A run still waiting is kept until it ends.
  await db
    .delete(automationRuns)
    .where(
      and(
        lt(automationRuns.startedAt, cutoff),
        notInArray(automationRuns.status, ['running', 'waiting', 'needs_approval']),
      ),
    );
  await db
    .delete(automationEvents)
    .where(
      and(
        lt(automationEvents.occurredAt, cutoff),
        sql`not exists (select 1 from automation_runs r where r.event_id = ${automationEvents.id})`,
      ),
    );
}
