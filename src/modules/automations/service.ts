import 'server-only';

import { and, count, eq, isNull } from 'drizzle-orm';

import { automationActions, automations } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { hasFeature, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { listRoleOptions } from '@/modules/access/queries';
import { listCategories } from '@/modules/inventory/queries';
import { filterActiveMemberIds } from '@/modules/members/queries';
import { loadPipelineConfig } from '@/modules/pipelines/queries';

import { MAX_AUTOMATIONS, TRIGGER_FEATURE, type Trigger } from './catalog';
import type {
  LowStockConditions,
  SaveAutomationInput,
  StageChangedConditions,
  StaleConditions,
} from './schemas';

/**
 * Rules (ADR-114). Saving a rule makes the person saving it the one it runs as: its steps run
 * with their permissions, so nobody can set up a rule that acts with someone else's.
 */

const invalid = (field: string, message: string) =>
  new AppError('VALIDATION', message, { [field]: [message] });

/**
 * Everything a rule names must belong to this business and still be there. Runs before the write
 * transaction: each lookup reads under RLS on its own.
 */
async function assertReferences(ctx: TenantContext, input: SaveAutomationInput) {
  if (!hasFeature(ctx, TRIGGER_FEATURE[input.trigger])) {
    throw invalid('trigger', 'That feature is switched off for your business.');
  }

  if (input.trigger === 'inventory.low_stock') {
    const conditions = input.conditions as LowStockConditions;
    if (conditions.categoryId) {
      const categories = await listCategories(ctx);
      if (!categories.some((category) => category.id === conditions.categoryId)) {
        throw invalid('conditions', 'Choose one of your stock categories.');
      }
    }
  } else {
    const conditions = input.conditions as StageChangedConditions & StaleConditions;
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
  let roleId: string | null = null;
  for (const action of input.actions) {
    if (action.type === 'create_task' && action.config.userId) people.add(action.config.userId);
    if (action.type === 'notify') {
      action.config.userIds.forEach((userId) => people.add(userId));
      if (action.config.to === 'role') roleId = action.config.roleId;
    }
  }
  if (people.size > 0) {
    const active = await filterActiveMemberIds(ctx, [...people]);
    if (active.length !== people.size) throw invalid('actions', 'Choose people from your team.');
  }
  if (roleId) {
    const roles = await listRoleOptions(ctx);
    if (!roles.some((role) => role.id === roleId))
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
        .set(values)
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
    }
    await tx
      .update(automations)
      .set({ isActive: input.isActive, runAsUserId: ctx.userId, updatedBy: ctx.userId })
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
