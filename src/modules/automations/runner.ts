import 'server-only';

import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import {
  automationActions,
  automationEvents,
  automationRuns,
  automations,
  tenants,
} from '@/db/schema';
import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import { hasFeature, loadTenantContext, type TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { getItem } from '@/modules/inventory/queries';
import { filterActiveMemberIds, listMemberIdsInRole } from '@/modules/members/queries';
import { sendNotices } from '@/modules/notifications/service';
import { getOpportunity } from '@/modules/opportunities/queries';
import { loadPipelineConfig } from '@/modules/pipelines/queries';
import { startProjectForOpportunity } from '@/modules/projects/service';
import { draftReorder } from '@/modules/purchasing/service';
import { createTask } from '@/modules/tasks/service';

import {
  ACTION_FEATURE,
  fillTemplate,
  MAX_PROJECT_TASKS,
  TRIGGER_FEATURE,
  type ActionType,
  type Trigger,
} from './catalog';
import {
  createProjectConfigSchema,
  createTaskConfigSchema,
  notifyConfigSchema,
  type CreateProjectConfig,
  type Conditions,
  conditionsSchemaFor,
} from './schemas';

/**
 * Runs automations for the events their triggers recorded (ADR-114). Events, rules and the log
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
  recordType?: 'task' | 'project' | 'purchase_order' | 'notification';
  recordId?: string;
};

type EventRow = typeof automationEvents.$inferSelect;
type Subject = {
  id: string;
  name: string;
  stage: string | null;
  pipelineId: string | null;
  stageId: string | null;
  ownerUserId: string | null;
  url: string;
  supplierItemId: string | null;
  reorderQuantity: string | null;
};

const id = (value: unknown) => (typeof value === 'string' ? value : null);

/** Whether a rule's conditions match what happened. Pure, so it is unit tested. */
export function conditionsMatch(
  trigger: Trigger,
  rawConditions: unknown,
  payload: Record<string, unknown>,
): boolean {
  const parsed = conditionsSchemaFor(trigger).safeParse(rawConditions ?? {});
  if (!parsed.success) return false;
  const conditions = parsed.data as Conditions & Record<string, string | null>;
  if (trigger === 'opportunity.stage_changed') {
    if (conditions.pipelineId && conditions.pipelineId !== id(payload.pipelineId)) return false;
    if (conditions.toStageId && conditions.toStageId !== id(payload.toStageId)) return false;
    if (conditions.toCategory && conditions.toCategory !== id(payload.status)) return false;
    return true;
  }
  if (trigger === 'opportunity.stale') {
    if (conditions.pipelineId && conditions.pipelineId !== id(payload.pipelineId)) return false;
    if (conditions.stageId && conditions.stageId !== id(payload.stageId)) return false;
    return true;
  }
  if (conditions.categoryId && conditions.categoryId !== id(payload.categoryId)) return false;
  return true;
}

/** The overall result from the steps' results. */
export function runStatus(steps: StepResult[]): 'succeeded' | 'failed' | 'partial' | 'skipped' {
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

async function loadSubject(ctx: TenantContext, event: EventRow): Promise<Subject> {
  if (event.subjectType === 'opportunity') {
    const opportunity = await getOpportunity(ctx, event.subjectId);
    return {
      id: opportunity.id,
      name: opportunity.name,
      stage: opportunity.stageName,
      pipelineId: opportunity.pipelineId,
      stageId: opportunity.stageId,
      ownerUserId: opportunity.ownerUserId,
      url: `/opportunities/${opportunity.id}`,
      supplierItemId: null,
      reorderQuantity: null,
    };
  }
  const item = await getItem(ctx, event.subjectId);
  if (!item) throw new AppError('NOT_FOUND', 'That item was not found.');
  return {
    id: item.id,
    name: item.name,
    stage: null,
    pipelineId: null,
    stageId: null,
    ownerUserId: null,
    url: `/inventory/${item.id}`,
    supplierItemId: item.supplierItemId,
    reorderQuantity: item.reorderQuantity,
  };
}

async function runStep(
  ctx: TenantContext,
  automationId: string,
  runId: string,
  action: { id: string; type: string; config: unknown },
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
      ...(event.subjectType === 'opportunity' ? { opportunityId: subject.id } : {}),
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
      automationId,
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
    const wanted =
      config.to === 'owner'
        ? subject.ownerUserId
          ? [subject.ownerUserId]
          : []
        : config.to === 'users'
          ? config.userIds
          : config.roleId
            ? await listMemberIdsInRole(ctx, config.roleId)
            : [];
    const people = await filterActiveMemberIds(ctx, [...new Set(wanted)]);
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
      message: `Notified ${people.length} ${people.length === 1 ? 'person' : 'people'}.`,
      recordType: 'notification',
    };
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
    automationId,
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

/** Runs one rule for one event and records what it did. Never throws. */
async function runAutomation(
  automation: typeof automations.$inferSelect,
  actions: { id: string; type: string; config: unknown }[],
  event: EventRow,
): Promise<void> {
  const db = adminDb();
  // The run row is the claim: the unique (automation, event) key means a rule acts once per event.
  const [run] = await db
    .insert(automationRuns)
    .values({
      tenantId: event.tenantId,
      automationId: automation.id,
      eventId: event.id,
      status: 'skipped',
    })
    .onConflictDoNothing()
    .returning({ id: automationRuns.id });
  if (!run) {
    // A run that never finished belonged to a runner that died part-way: say so, do not redo it.
    await db
      .update(automationRuns)
      .set({
        status: 'failed',
        finishedAt: new Date(),
        steps: [{ status: 'failed', message: 'Interrupted. Check what it had already done.' }],
      })
      .where(
        and(
          eq(automationRuns.automationId, automation.id),
          eq(automationRuns.eventId, event.id),
          isNull(automationRuns.finishedAt),
        ),
      );
    return;
  }

  const finish = (
    steps: StepResult[] | { status: StepStatus; message: string }[],
    status?: string,
  ) =>
    db
      .update(automationRuns)
      .set({
        status: (status ?? runStatus(steps as StepResult[])) as 'succeeded',
        steps,
        finishedAt: new Date(),
      })
      .where(eq(automationRuns.id, run.id));

  const ctx = await loadTenantContext(
    { sub: automation.runAsUserId, role: 'authenticated' },
    event.tenantId,
  ).catch(() => null);
  if (!ctx || ctx.tenantId !== event.tenantId || ctx.ageStatus === 'under_age') {
    await finish(
      [{ status: 'failed', message: 'The person this automation runs as no longer has access.' }],
      'failed',
    );
    return;
  }
  const feature = TRIGGER_FEATURE[automation.trigger as Trigger];
  if (!hasFeature(ctx, 'automations') || !hasFeature(ctx, feature)) {
    await finish([{ status: 'skipped', message: 'This feature is switched off.' }], 'skipped');
    return;
  }

  let subject: Subject;
  try {
    subject = await loadSubject(ctx, event);
  } catch (error) {
    await finish([{ status: 'failed', message: failureMessage(error) }], 'failed');
    return;
  }

  const steps: StepResult[] = [];
  for (const action of actions) {
    try {
      const result = await runStep(ctx, automation.id, run.id, action, event, subject);
      steps.push({ actionId: action.id, type: action.type as ActionType, ...result });
    } catch (error) {
      steps.push({
        actionId: action.id,
        type: action.type as ActionType,
        status: 'failed',
        message: failureMessage(error),
      });
    }
  }
  await finish(steps);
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
  const events = await claimEvents(tenantId);
  if (events.length === 0) return 0;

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
  return events.length;
}

/** After a person's change is sent back: run what it started, if anything is waiting. */
export async function runPendingAutomations(tenantId: string): Promise<void> {
  const [waiting] = await adminDb()
    .select({ id: automationEvents.id })
    .from(automationEvents)
    .where(
      and(
        eq(automationEvents.tenantId, tenantId),
        isNull(automationEvents.processedAt),
        lt(automationEvents.attempts, MAX_ATTEMPTS),
      ),
    )
    .limit(1);
  if (!waiting) return;
  await processAutomationEvents(tenantId);
}

/** Finds opportunities that have gone quiet, for rules that watch for it. */
export async function emitStaleEvents(tenantId: string): Promise<number> {
  const rows = (await adminDb().execute(
    sql`select app.automation_emit_stale(${tenantId}::uuid) as added`,
  )) as unknown as { added: number }[];
  return rows[0]?.added ?? 0;
}

/** The scheduler's run: stale checks for every open business, then everything waiting. */
export async function runAllAutomations(): Promise<{ stale: number; handled: number }> {
  const db = adminDb();
  const businesses = await db
    .selectDistinct({ id: automations.tenantId })
    .from(automations)
    .innerJoin(tenants, eq(tenants.id, automations.tenantId))
    .where(
      and(
        eq(automations.trigger, 'opportunity.stale'),
        eq(automations.isActive, true),
        isNull(automations.deletedAt),
        inArray(tenants.status, [...OPEN_TENANT_STATUSES]),
      ),
    );
  let stale = 0;
  for (const business of businesses) stale += await emitStaleEvents(business.id);
  let handled = 0;
  for (let round = 0; round < 20; round += 1) {
    const count = await processAutomationEvents();
    handled += count;
    if (count < BATCH) break;
  }
  await pruneLog();
  return { stale, handled };
}

/** The log is kept for 90 days: older runs, then the events they answered. */
async function pruneLog(): Promise<void> {
  const cutoff = sql`now() - make_interval(days => ${KEEP_DAYS})`;
  const db = adminDb();
  await db.delete(automationRuns).where(lt(automationRuns.startedAt, cutoff));
  await db
    .delete(automationEvents)
    .where(
      and(
        lt(automationEvents.occurredAt, cutoff),
        sql`not exists (select 1 from automation_runs r where r.event_id = ${automationEvents.id})`,
      ),
    );
}
