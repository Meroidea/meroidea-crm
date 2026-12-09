import 'server-only';

import { and, asc, eq, isNull, or } from 'drizzle-orm';

import { lostReasons, pipelineStages, pipelines } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { loadStageDocumentGates } from '@/modules/documents/queries';
import type { TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

export type StageCategory = 'open' | 'won' | 'lost';

/** What a pipeline's stages track: opportunities, or the items inside them (ADR-018). */
export type PipelineObject = 'opportunity' | 'opportunity_item';

export type ChecklistItem = { id: string; label: string };

export type Stage = {
  id: string;
  name: string;
  position: number;
  category: StageCategory;
  probability: number | null;
  color: string | null;
  staleAfterDays: number | null;
  isActive: boolean;
  ownerUserId: string | null;
  ownerTeamId: string | null;
  onEnter: 'notify' | 'reassign' | 'task';
  requiredFields: string[];
  /** Document types an opportunity must have verified or waived to enter it (ADR-106). */
  requiredDocumentTypeIds: string[];
  checklist: ChecklistItem[];
  requiresApproval: boolean;
  /** Item stages: entering moves the opportunity forward to this stage, never back. */
  advancesParentToStageId: string | null;
};

export type PipelineSummary = {
  id: string;
  name: string;
  objectType: PipelineObject;
  leadType: 'b2b' | 'b2c' | null;
  /** Opportunity pipelines: the item pipeline their items use; null means the default one. */
  itemPipelineId: string | null;
  isDefault: boolean;
  isActive: boolean;
};

const summaryColumns = {
  id: pipelines.id,
  name: pipelines.name,
  objectType: pipelines.objectType,
  leadType: pipelines.leadType,
  itemPipelineId: pipelines.itemPipelineId,
  isDefault: pipelines.isDefault,
  isActive: pipelines.isActive,
};

export type PipelineConfig = PipelineSummary & {
  stages: Stage[];
  lostReasons: { id: string; name: string }[];
};

function parseChecklist(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) =>
    typeof item === 'object' &&
    item !== null &&
    typeof (item as ChecklistItem).id === 'string' &&
    typeof (item as ChecklistItem).label === 'string'
      ? [{ id: (item as ChecklistItem).id, label: (item as ChecklistItem).label }]
      : [],
  );
}

const ON_ENTER = ['notify', 'reassign', 'task'] as const;

export async function listPipelineSummaries(
  tx: Tx,
  tenantId: string,
  objectType: PipelineObject = 'opportunity',
): Promise<PipelineSummary[]> {
  return tx
    .select(summaryColumns)
    .from(pipelines)
    .where(and(eq(pipelines.tenantId, tenantId), eq(pipelines.objectType, objectType)))
    .orderBy(asc(pipelines.position), asc(pipelines.createdAt));
}

export async function getPipelineSummaries(
  ctx: TenantContext,
  objectType: PipelineObject = 'opportunity',
): Promise<PipelineSummary[]> {
  return withRls(ctx, (tx) => listPipelineSummaries(tx, ctx.tenantId, objectType));
}

/**
 * One pipeline with its stages (active and inactive) and the lost reasons: the named one, or the
 * workspace's default of that kind when none is named. `any` finds a named pipeline of either
 * kind, for the settings screens that edit stages by id.
 */
export async function loadPipelineConfig(
  tx: Tx,
  ctx: Pick<TenantContext, 'tenantId'>,
  pipelineId?: string | null,
  objectType: PipelineObject | 'any' = 'opportunity',
): Promise<PipelineConfig> {
  if (objectType === 'any' && !pipelineId) {
    throw new AppError('NOT_FOUND', 'That pipeline was not found.');
  }
  const [pipeline] = await tx
    .select(summaryColumns)
    .from(pipelines)
    .where(
      and(
        eq(pipelines.tenantId, ctx.tenantId),
        objectType === 'any' ? undefined : eq(pipelines.objectType, objectType),
        pipelineId ? eq(pipelines.id, pipelineId) : eq(pipelines.isDefault, true),
      ),
    )
    .limit(1);
  if (!pipeline) {
    throw new AppError(
      'NOT_FOUND',
      pipelineId ? 'That pipeline was not found.' : 'This workspace has no pipeline yet.',
    );
  }

  const [stages, reasons] = await Promise.all([
    tx
      .select()
      .from(pipelineStages)
      .where(
        and(eq(pipelineStages.tenantId, ctx.tenantId), eq(pipelineStages.pipelineId, pipeline.id)),
      )
      .orderBy(asc(pipelineStages.position)),
    tx
      .select({ id: lostReasons.id, name: lostReasons.name })
      .from(lostReasons)
      .where(and(eq(lostReasons.tenantId, ctx.tenantId), eq(lostReasons.isActive, true)))
      .orderBy(asc(lostReasons.position), asc(lostReasons.name)),
  ]);

  const gates = await loadStageDocumentGates(
    tx,
    ctx,
    stages.map((stage) => stage.id),
  );

  return {
    ...pipeline,
    stages: stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      position: stage.position,
      category: stage.category,
      probability: stage.probability,
      color: stage.color,
      staleAfterDays: stage.staleAfterDays,
      isActive: stage.isActive,
      ownerUserId: stage.ownerUserId,
      ownerTeamId: stage.ownerTeamId,
      onEnter: (ON_ENTER as readonly string[]).includes(stage.onEnter)
        ? (stage.onEnter as Stage['onEnter'])
        : 'notify',
      requiredFields: stage.requiredFields,
      requiredDocumentTypeIds: gates.get(stage.id) ?? [],
      checklist: parseChecklist(stage.checklist),
      requiresApproval: stage.requiresApproval,
      advancesParentToStageId: stage.advancesParentToStageId,
    })),
    lostReasons: reasons,
  };
}

/** A pipeline with its stages: the named one, or the default. */
export async function getPipelineConfig(
  ctx: TenantContext,
  pipelineId?: string | null,
  objectType: PipelineObject | 'any' = 'opportunity',
): Promise<PipelineConfig> {
  return withRls(ctx, (tx) => loadPipelineConfig(tx, ctx, pipelineId, objectType));
}

/**
 * The item pipeline an opportunity pipeline's items use: the one it names, else the workspace's
 * default item pipeline. Null when the business tracks no items, or that pipeline is switched off.
 */
export async function loadItemPipelineFor(
  tx: Tx,
  ctx: Pick<TenantContext, 'tenantId'>,
  opportunityPipelineId: string,
): Promise<PipelineConfig | null> {
  const [parent] = await tx
    .select({ itemPipelineId: pipelines.itemPipelineId })
    .from(pipelines)
    .where(and(eq(pipelines.tenantId, ctx.tenantId), eq(pipelines.id, opportunityPipelineId)))
    .limit(1);
  if (!parent) return null;
  const config = await loadPipelineConfig(tx, ctx, parent.itemPipelineId, 'opportunity_item').catch(
    (error: unknown) => {
      if (error instanceof AppError && error.code === 'NOT_FOUND') return null;
      throw error;
    },
  );
  return config?.isActive ? config : null;
}

/** Where converted leads of a type start: the first active pipeline set for that type, else the default. */
export async function pipelineIdForLeadType(
  tx: Tx,
  tenantId: string,
  leadType: 'b2b' | 'b2c' | null,
): Promise<string | null> {
  if (!leadType) return null;
  const [match] = await tx
    .select({ id: pipelines.id })
    .from(pipelines)
    .where(
      and(
        eq(pipelines.tenantId, tenantId),
        eq(pipelines.objectType, 'opportunity'),
        eq(pipelines.isActive, true),
        or(eq(pipelines.leadType, leadType), isNull(pipelines.leadType)),
      ),
    )
    .orderBy(asc(pipelines.leadType), asc(pipelines.position))
    .limit(1);
  // `order by lead_type` puts the type's own pipeline before the shared ones (nulls last).
  return match?.id ?? null;
}

export { stageColorVar } from '@/lib/stage-color';

export async function getItemPipelineFor(
  ctx: TenantContext,
  opportunityPipelineId: string,
): Promise<PipelineConfig | null> {
  return withRls(ctx, (tx) => loadItemPipelineFor(tx, ctx, opportunityPipelineId));
}
