import 'server-only';

import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';

import {
  automationActions,
  automationEvents,
  automationRuns,
  automations,
  users,
} from '@/db/schema';
import { listRoleOptions } from '@/modules/access/queries';
import { listCategories } from '@/modules/inventory/queries';
import { listActiveMembers } from '@/modules/members/queries';
import { getPipelineSummaries, loadPipelineConfig } from '@/modules/pipelines/queries';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import {
  ACTION_FEATURE,
  ACTION_TYPES,
  TRIGGER_FEATURE,
  TRIGGERS,
  type ActionType,
  type Trigger,
} from './catalog';
import type { AutomationEditorOptions, AutomationRow, AutomationRunRow, RunStep } from './types';

const RECENT_RUNS = 50;

function parseSteps(raw: unknown): RunStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((step) => {
    if (typeof step !== 'object' || step === null) return [];
    const value = step as Record<string, unknown>;
    return [
      {
        type: typeof value.type === 'string' ? value.type : 'unknown',
        status: typeof value.status === 'string' ? value.status : 'failed',
        message: typeof value.message === 'string' ? value.message : null,
        recordType: typeof value.recordType === 'string' ? value.recordType : null,
        recordId: typeof value.recordId === 'string' ? value.recordId : null,
      },
    ];
  });
}

/** Every live rule with its steps, who it runs as and how it last went. */
export async function listAutomations(ctx: TenantContext): Promise<AutomationRow[]> {
  requirePermission(ctx, 'automations.manage');
  return withRls(ctx, async (tx) => {
    const rules = await tx
      .select({
        id: automations.id,
        name: automations.name,
        trigger: automations.trigger,
        conditions: automations.conditions,
        isActive: automations.isActive,
        runAsName: users.fullName,
        updatedAt: automations.updatedAt,
      })
      .from(automations)
      .leftJoin(users, eq(users.id, automations.runAsUserId))
      .where(and(eq(automations.tenantId, ctx.tenantId), isNull(automations.deletedAt)))
      .orderBy(asc(automations.name));
    if (rules.length === 0) return [];
    const ids = rules.map((rule) => rule.id);

    const [steps, runs] = await Promise.all([
      tx
        .select({
          automationId: automationActions.automationId,
          type: automationActions.type,
          config: automationActions.config,
        })
        .from(automationActions)
        .where(
          and(
            eq(automationActions.tenantId, ctx.tenantId),
            inArray(automationActions.automationId, ids),
          ),
        )
        .orderBy(asc(automationActions.position)),
      tx
        .selectDistinctOn([automationRuns.automationId], {
          automationId: automationRuns.automationId,
          status: automationRuns.status,
          startedAt: automationRuns.startedAt,
        })
        .from(automationRuns)
        .where(
          and(eq(automationRuns.tenantId, ctx.tenantId), inArray(automationRuns.automationId, ids)),
        )
        .orderBy(automationRuns.automationId, desc(automationRuns.startedAt)),
    ]);

    return rules.map((rule) => {
      const last = runs.find((run) => run.automationId === rule.id);
      return {
        id: rule.id,
        name: rule.name,
        trigger: rule.trigger as Trigger,
        conditions: (rule.conditions ?? {}) as Record<string, unknown>,
        isActive: rule.isActive,
        runAsName: rule.runAsName ?? 'A former team member',
        updatedAt: rule.updatedAt,
        actions: steps
          .filter((step) => step.automationId === rule.id)
          .map((step) => ({
            type: step.type as ActionType,
            config: (step.config ?? {}) as Record<string, unknown>,
          })),
        lastRun: last ? { status: last.status, at: last.startedAt } : null,
      };
    });
  });
}

/** The workflow log: the latest runs, newest first. */
export async function listRecentRuns(ctx: TenantContext): Promise<AutomationRunRow[]> {
  requirePermission(ctx, 'automations.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: automationRuns.id,
        automationName: automations.name,
        status: automationRuns.status,
        steps: automationRuns.steps,
        startedAt: automationRuns.startedAt,
        subjectType: automationEvents.subjectType,
        subjectId: automationEvents.subjectId,
      })
      .from(automationRuns)
      .innerJoin(
        automations,
        and(
          eq(automations.tenantId, automationRuns.tenantId),
          eq(automations.id, automationRuns.automationId),
        ),
      )
      .innerJoin(
        automationEvents,
        and(
          eq(automationEvents.tenantId, automationRuns.tenantId),
          eq(automationEvents.id, automationRuns.eventId),
        ),
      )
      .where(eq(automationRuns.tenantId, ctx.tenantId))
      .orderBy(desc(automationRuns.startedAt))
      .limit(RECENT_RUNS),
  );
  return rows.map((row) => ({
    id: row.id,
    automationName: row.automationName,
    status: row.status,
    startedAt: row.startedAt,
    subjectHref:
      row.subjectType === 'opportunity'
        ? `/opportunities/${row.subjectId}`
        : row.subjectType === 'inventory_item'
          ? `/inventory/${row.subjectId}`
          : null,
    steps: parseSteps(row.steps),
  }));
}

/** What the rule editor offers: only what this business has switched on and this person can see. */
export async function getAutomationEditorOptions(
  ctx: TenantContext,
): Promise<AutomationEditorOptions> {
  requirePermission(ctx, 'automations.manage');
  const triggers = TRIGGERS.filter((trigger) => hasFeature(ctx, TRIGGER_FEATURE[trigger]));
  const actions = ACTION_TYPES.filter((type) => {
    const feature = ACTION_FEATURE[type];
    return !feature || hasFeature(ctx, feature);
  });

  const crm = hasFeature(ctx, 'opportunities');
  const [summaries, categories, members, roles] = await Promise.all([
    crm ? getPipelineSummaries(ctx) : Promise.resolve([]),
    hasFeature(ctx, 'inventory') && hasPermission(ctx, 'inventory.view')
      ? listCategories(ctx)
      : Promise.resolve([]),
    listActiveMembers(ctx),
    listRoleOptions(ctx),
  ]);
  const pipelines = await withRls(ctx, async (tx) => {
    const configs = [];
    for (const summary of summaries.filter((candidate) => candidate.isActive)) {
      configs.push(await loadPipelineConfig(tx, ctx, summary.id));
    }
    return configs;
  });

  return {
    triggers,
    actions,
    pipelines: pipelines.map((pipeline) => ({
      id: pipeline.id,
      name: pipeline.name,
      stages: pipeline.stages
        .filter((stage) => stage.isActive)
        .map((stage) => ({
          id: stage.id,
          name: stage.name,
          category: stage.category,
          checklistCount: stage.checklist.length,
        })),
    })),
    categories,
    members,
    roles: roles.map(({ id, name }) => ({ id, name })),
  };
}
