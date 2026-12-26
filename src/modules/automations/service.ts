import 'server-only';

import { and, count, eq, isNull, sql } from 'drizzle-orm';

import { automationActions, automationEvents, automationRuns, automations } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { listRoleOptions } from '@/modules/access/queries';
import { listCategories } from '@/modules/inventory/queries';
import { listActiveLeadSources } from '@/modules/lead-sources/queries';
import { filterActiveMemberIds } from '@/modules/members/queries';
import { loadPipelineConfig } from '@/modules/pipelines/queries';

import {
  ACTION_FEATURE,
  MAX_AUTOMATIONS,
  TRIGGER_FEATURE,
  TRIGGER_PERMISSION,
  type Trigger,
} from './catalog';
import { reviewLinkUrl, sendPrepared, type EmailStep } from './emails';
import type { SaveAutomationInput } from './schemas';
import { loadSubject } from './subjects';

/**
 * Rules (ADR-114). Saving a rule makes the person saving it the one it runs as: its steps run
 * with their permissions, so nobody can set up a rule that acts with someone else's.
 */

const invalid = (field: string, message: string) =>
  new AppError('VALIDATION', message, { [field]: [message] });

/** A rule acts as whoever saves it, so they must be allowed to see what it watches. */
function assertCanWatch(ctx: TenantContext, trigger: Trigger) {
  if (!hasPermission(ctx, TRIGGER_PERMISSION[trigger])) {
    throw new AppError('FORBIDDEN', 'You don’t have access to what this automation watches.');
  }
}

/**
 * Everything a rule names must belong to this business and still be there. Runs before the write
 * transaction: each lookup reads under RLS on its own.
 */
async function assertReferences(ctx: TenantContext, input: SaveAutomationInput) {
  if (!hasFeature(ctx, TRIGGER_FEATURE[input.trigger])) {
    throw invalid('trigger', 'That feature is switched off for your business.');
  }
  assertCanWatch(ctx, input.trigger);
  for (const action of input.actions) {
    const feature = ACTION_FEATURE[action.type];
    if (feature && !hasFeature(ctx, feature)) {
      throw invalid('actions', 'A step needs a feature that is switched off for your business.');
    }
    if (
      action.type === 'send_email' &&
      `${action.config.subject} ${action.config.body}`.includes('{review_link}') &&
      !(await reviewLinkUrl(ctx))
    ) {
      throw invalid('actions', 'Create a review link in Reviews first, or take {review_link} out.');
    }
  }

  if (input.trigger === 'inventory.low_stock') {
    const { conditions } = input;
    if (conditions.categoryId) {
      const categories = await listCategories(ctx);
      if (!categories.some((category) => category.id === conditions.categoryId)) {
        throw invalid('conditions', 'Choose one of your stock categories.');
      }
    }
  } else if (input.trigger === 'contact.created') {
    const { sourceId } = input.conditions;
    if (sourceId && !(await listActiveLeadSources(ctx)).some((source) => source.id === sourceId)) {
      throw invalid('conditions', 'Choose one of your sources.');
    }
  } else if (
    input.trigger === 'opportunity.stage_changed' ||
    input.trigger === 'opportunity.stale'
  ) {
    const { conditions } = input;
    const stageId = conditions.toStageId ?? conditions.stageId ?? null;
    if (stageId && !conditions.pipelineId) {
      throw invalid('conditions', 'Choose the pipeline the stage belongs to.');
    }
    if (conditions.pipelineId) {
      const pipelineId = conditions.pipelineId;
      const pipeline = await withRls(ctx, (tx) => loadPipelineConfig(tx, ctx, pipelineId)).catch(
        () => null,
      );
      if (!pipeline) throw invalid('conditions', 'Choose one of your pipelines.');
      if (stageId && !pipeline.stages.some((stage) => stage.id === stageId)) {
        throw invalid('conditions', 'Choose a stage of that pipeline.');
      }
    }
  }

  const people = new Set<string>();
  const roleIds = new Set<string>();
  for (const action of input.actions) {
    if (action.type === 'create_task' && action.config.userId) people.add(action.config.userId);
    if (action.type === 'notify' || action.type === 'send_summary') {
      action.config.userIds.forEach((userId) => people.add(userId));
      if (action.config.to === 'role' && action.config.roleId) roleIds.add(action.config.roleId);
    }
  }
  if (people.size > 0) {
    const active = await filterActiveMemberIds(ctx, [...people]);
    if (active.length !== people.size) throw invalid('actions', 'Choose people from your team.');
  }
  if (roleIds.size > 0) {
    const known = new Set((await listRoleOptions(ctx)).map((role) => role.id));
    if ([...roleIds].some((roleId) => !known.has(roleId)))
      throw invalid('actions', 'Choose one of your roles.');
  }
}

async function findAutomation(tx: Tx, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select({ id: automations.id, isActive: automations.isActive, trigger: automations.trigger })
    .from(automations)
    .where(
      and(
        eq(automations.tenantId, ctx.tenantId),
        eq(automations.id, id),
        isNull(automations.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'That automation was not found.');
  return row;
}

export async function saveAutomation(
  ctx: TenantContext,
  input: SaveAutomationInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'automations.manage');
  await assertReferences(ctx, input);
  return withRls(ctx, async (tx) => {
    const values = {
      name: input.name,
      trigger: input.trigger,
      conditions: input.conditions,
      isActive: input.isActive,
      runAsUserId: ctx.userId,
      updatedBy: ctx.userId,
    };

    let automationId: string;
    if (input.id) {
      const existing = await findAutomation(tx, ctx, input.id);
      await tx
        .update(automations)
        .set(input.isActive && !existing.isActive ? { ...values, activeSince: new Date() } : values)
        .where(and(eq(automations.tenantId, ctx.tenantId), eq(automations.id, existing.id)));
      await tx
        .delete(automationActions)
        .where(
          and(
            eq(automationActions.tenantId, ctx.tenantId),
            eq(automationActions.automationId, existing.id),
          ),
        );
      automationId = existing.id;
    } else {
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(automations)
        .where(and(eq(automations.tenantId, ctx.tenantId), isNull(automations.deletedAt)));
      if (total >= MAX_AUTOMATIONS) {
        throw new AppError('CONFLICT', `A business can have up to ${MAX_AUTOMATIONS} automations.`);
      }
      const [created] = await tx
        .insert(automations)
        .values({ ...values, tenantId: ctx.tenantId, createdBy: ctx.userId })
        .returning({ id: automations.id });
      if (!created) throw new AppError('INTERNAL', 'The automation could not be saved.');
      automationId = created.id;
    }

    await tx.insert(automationActions).values(
      input.actions.map((action, position) => ({
        tenantId: ctx.tenantId,
        automationId,
        position,
        type: action.type,
        config: action.config,
      })),
    );
    await audit(tx, ctx, {
      action: input.id ? 'update' : 'create',
      entityType: 'automation',
      entityId: automationId,
      context: {
        trigger: input.trigger,
        active: input.isActive,
        steps: input.actions.map((action) => action.type),
      },
    });
    return { id: automationId };
  });
}

/** Switches a rule on or off. Switching one on makes the person doing it the one it runs as. */
export async function setAutomationActive(
  ctx: TenantContext,
  input: { id: string; isActive: boolean },
): Promise<{ id: string }> {
  requirePermission(ctx, 'automations.manage');
  return withRls(ctx, async (tx) => {
    const existing = await findAutomation(tx, ctx, input.id);
    if (input.isActive) {
      if (!hasFeature(ctx, TRIGGER_FEATURE[existing.trigger as Trigger])) {
        throw new AppError('VALIDATION', 'That feature is switched off for your business.');
      }
      assertCanWatch(ctx, existing.trigger as Trigger);
    }
    await tx
      .update(automations)
      .set({
        isActive: input.isActive,
        runAsUserId: ctx.userId,
        updatedBy: ctx.userId,
        ...(input.isActive && !existing.isActive ? { activeSince: new Date() } : {}),
      })
      .where(and(eq(automations.tenantId, ctx.tenantId), eq(automations.id, existing.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'automation',
      entityId: existing.id,
      changes: { isActive: [existing.isActive, input.isActive] },
    });
    return { id: existing.id };
  });
}

/** Removes a rule. Its log stays for its 90 days. */
export async function deleteAutomation(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'automations.manage');
  return withRls(ctx, async (tx) => {
    const existing = await findAutomation(tx, ctx, id);
    await tx
      .update(automations)
      .set({
        deletedAt: new Date(),
        isActive: false,
        runAsUserId: ctx.userId,
        updatedBy: ctx.userId,
      })
      .where(and(eq(automations.tenantId, ctx.tenantId), eq(automations.id, existing.id)));
    await audit(tx, ctx, { action: 'delete', entityType: 'automation', entityId: existing.id });
    return { id: existing.id };
  });
}

type Answer = 'claim' | 'release' | 'sent' | 'decline';

/** The database moves the run (app.automation_answer): sessions cannot write runs themselves. */
async function answer(tx: Tx, runId: string, value: Answer): Promise<boolean> {
  const rows = (await tx.execute(
    sql`select app.automation_answer(${runId}::uuid, ${value}) as ok`,
  )) as unknown as { ok: boolean }[];
  return rows[0]?.ok === true;
}

const alreadyAnswered = () =>
  new AppError('CONFLICT', 'Someone has already answered this one. Reload to see what is left.');

/**
 * Sends an email an automation prepared, as the person approving it: their name, their reply
 * address, their permissions and the words they saw (ADR-148). The run then goes on by itself.
 */
export async function approveEmail(
  ctx: TenantContext,
  input: { runId: string; subject: string; body: string },
): Promise<{ id: string }> {
  requirePermission(ctx, 'automations.manage');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        pending: automationRuns.pending,
        status: automationRuns.status,
        type: automationEvents.type,
        subjectType: automationEvents.subjectType,
        subjectId: automationEvents.subjectId,
        payload: automationEvents.payload,
      })
      .from(automationRuns)
      .innerJoin(automationEvents, eq(automationEvents.id, automationRuns.eventId))
      .where(and(eq(automationRuns.tenantId, ctx.tenantId), eq(automationRuns.id, input.runId)))
      .limit(1),
  );
  if (!row) throw new AppError('NOT_FOUND', 'That email was not found.');
  const step = (row.pending as EmailStep[])[0];
  if (row.status !== 'needs_approval' || !step) throw alreadyAnswered();

  const subject = await loadSubject(ctx, row, { resumed: true });
  if (subject.settled) throw new AppError('CONFLICT', `No longer needed. ${subject.settled}`);

  // Taken before it is sent, so two people approving together can never send it twice.
  if (!(await withRls(ctx, (tx) => answer(tx, input.runId, 'claim')))) throw alreadyAnswered();
  try {
    await sendPrepared(ctx, step, subject, { subject: input.subject, body: input.body });
  } catch (error) {
    await withRls(ctx, (tx) => answer(tx, input.runId, 'release'));
    throw error;
  }
  await withRls(ctx, async (tx) => {
    await answer(tx, input.runId, 'sent');
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'automation_run',
      entityId: input.runId,
      context: { email: 'approved' },
    });
  });
  return { id: input.runId };
}

/** Not this one: nothing is sent, and the run stops there. */
export async function declineEmail(ctx: TenantContext, runId: string): Promise<{ id: string }> {
  requirePermission(ctx, 'automations.manage');
  await withRls(ctx, async (tx) => {
    if (!(await answer(tx, runId, 'decline'))) throw alreadyAnswered();
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'automation_run',
      entityId: runId,
      context: { email: 'declined' },
    });
  });
  return { id: runId };
}
