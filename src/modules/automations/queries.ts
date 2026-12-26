import 'server-only';

import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  automationActions,
  automationEvents,
  automationRuns,
  automations,
  users,
} from '@/db/schema';
import { listRoleOptions } from '@/modules/access/queries';
import { listActiveLeadSources } from '@/modules/lead-sources/queries';
import { listCategories } from '@/modules/inventory/queries';
import { listActiveMembers } from '@/modules/members/queries';
import { getPipelineSummaries, loadPipelineConfig } from '@/modules/pipelines/queries';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import {
  ACTION_FEATURE,
  ACTION_TYPES,
  TRIGGER_FEATURE,
  TRIGGER_PERMISSION,
  TRIGGERS,
  type Trigger,
} from './catalog';
import { AppError } from '@/lib/errors';

import { prepareEmail, reviewLinkUrl, type EmailStep } from './emails';
import type { ActionInput, Conditions } from './schemas';
import { loadSubject, subjectHref } from './subjects';
import type {
  AutomationEditorOptions,
  AutomationRow,
  AutomationRunRow,
  EmailApproval,
  RunStep,
} from './types';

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
        conditions: (rule.conditions ?? {}) as Conditions,
        isActive: rule.isActive,
        runAsName: rule.runAsName ?? 'A former team member',
        updatedAt: rule.updatedAt,
        actions: steps
          .filter((step) => step.automationId === rule.id)
          // Checked by Zod when it was saved.
          .map((step) => ({ type: step.type, config: step.config ?? {} }) as ActionInput),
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
    subjectHref: subjectHref(row.subjectType, row.subjectId),
    steps: parseSteps(row.steps),
  }));
}

/** What the rule editor offers: only what this business has switched on and this person can see. */
export async function getAutomationEditorOptions(
  ctx: TenantContext,
): Promise<AutomationEditorOptions> {
  requirePermission(ctx, 'automations.manage');
  const triggers = TRIGGERS.filter(
    (trigger) =>
      hasFeature(ctx, TRIGGER_FEATURE[trigger]) && hasPermission(ctx, TRIGGER_PERMISSION[trigger]),
  );
  const actions = ACTION_TYPES.filter((type) => {
    const feature = ACTION_FEATURE[type];
    return !feature || hasFeature(ctx, feature);
  });

  const crm = triggers.includes('opportunity.stage_changed');
  const [summaries, categories, sources, members, roles, reviewLink] = await Promise.all([
    crm ? getPipelineSummaries(ctx) : Promise.resolve([]),
    hasFeature(ctx, 'inventory') && hasPermission(ctx, 'inventory.view')
      ? listCategories(ctx)
      : Promise.resolve([]),
    triggers.includes('contact.created') ? listActiveLeadSources(ctx) : Promise.resolve([]),
    listActiveMembers(ctx),
    listRoleOptions(ctx),
    reviewLinkUrl(ctx),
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
    sources: sources.map(({ id, name }) => ({ id, name })),
    members,
    roles: roles.map(({ id, name }) => ({ id, name })),
    hasReviewLink: reviewLink !== null,
    labels: {
      opportunity: ctx.tenant.labels.opportunity.singular.toLowerCase(),
      contact: ctx.tenant.labels.contact.singular.toLowerCase(),
    },
  };
}

const APPROVALS_SHOWN = 20;

/**
 * Emails waiting for someone's OK (ADR-148), written out as this person would send them. Read with
 * their own permissions: a record out of their reach shows no words, only that it is there.
 */
export async function listEmailApprovals(
  ctx: TenantContext,
): Promise<{ items: EmailApproval[]; total: number }> {
  requirePermission(ctx, 'automations.manage');
  const waiting = and(
    eq(automationRuns.tenantId, ctx.tenantId),
    eq(automationRuns.status, 'needs_approval'),
    isNull(automations.deletedAt),
  );
  const [rows, [total]] = await withRls(ctx, async (tx) => [
    await tx
      .select({
        runId: automationRuns.id,
        pending: automationRuns.pending,
        automationName: automations.name,
        type: automationEvents.type,
        subjectType: automationEvents.subjectType,
        subjectId: automationEvents.subjectId,
        payload: automationEvents.payload,
      })
      .from(automationRuns)
      .innerJoin(automations, eq(automations.id, automationRuns.automationId))
      .innerJoin(automationEvents, eq(automationEvents.id, automationRuns.eventId))
      .where(waiting)
      .orderBy(asc(automationRuns.resumeAt))
      .limit(APPROVALS_SHOWN),
    await tx
      .select({ n: count() })
      .from(automationRuns)
      .innerJoin(automations, eq(automations.id, automationRuns.automationId))
      .where(waiting),
  ]);

  const items = await Promise.all(
    rows.map(async (row): Promise<EmailApproval> => {
      const shell = {
        runId: row.runId,
        automationName: row.automationName,
        about: 'A record',
        href: subjectHref(row.subjectType, row.subjectId) ?? '/automations',
        to: null,
        toName: null,
        subject: '',
        body: '',
      };
      try {
        const subject = await loadSubject(ctx, row, { resumed: true });
        const known = { ...shell, about: subject.name, href: subject.url };
        if (subject.settled) return { ...known, problem: `No longer needed. ${subject.settled}` };
        const step = (row.pending as EmailStep[])[0];
        if (!step) return { ...known, problem: 'There is nothing left to send.' };
        try {
          return { ...known, ...(await prepareEmail(ctx, step, subject)), problem: null };
        } catch (error) {
          if (error instanceof AppError) return { ...known, problem: error.message };
          throw error;
        }
      } catch (error) {
        if (error instanceof AppError) {
          return { ...shell, problem: 'You don’t have access to what this email is about.' };
        }
        throw error;
      }
    }),
  );
  return { items, total: total?.n ?? 0 };
}

/** Steps done in the last 30 days: what the automations have taken off people's hands. */
export async function countStepsDone(ctx: TenantContext): Promise<number> {
  requirePermission(ctx, 'automations.manage');
  const [row] = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select count(*)::int as n
      from automation_runs r, jsonb_array_elements(r.steps) s
      where r.tenant_id = ${ctx.tenantId} and r.started_at >= now() - interval '30 days'
        and s ->> 'status' = 'done' and s ->> 'type' <> 'wait'`),
  )) as unknown as { n: number }[];
  return row?.n ?? 0;
}
