import 'server-only';

import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  documentRequirements,
  documents,
  documentTypes,
  opportunities,
  opportunityItems,
  pipelineStageDocuments,
  pipelineStages,
  pipelines,
  users,
} from '@/db/schema';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import { assertContactVisible, assertOpportunityVisible } from './access';
import type { Checklist, ChecklistFile, DocumentLevel, DocumentTypeRow } from './types';

const verifiers = alias(users, 'verifier_users');
const uploaders = alias(users, 'uploader_users');
const LEVEL_ORDER: Record<DocumentLevel, number> = { contact: 0, opportunity: 1, item: 2 };

/** The documents each stage needs (ADR-106), for the pipeline editor and the stage gates. */
export async function loadStageDocumentGates(
  tx: Tx,
  ctx: Pick<TenantContext, 'tenantId'>,
  stageIds: string[],
): Promise<Map<string, string[]>> {
  const gates = new Map<string, string[]>();
  if (stageIds.length === 0) return gates;
  const rows = await tx
    .select({
      stageId: pipelineStageDocuments.stageId,
      typeId: pipelineStageDocuments.documentTypeId,
    })
    .from(pipelineStageDocuments)
    .innerJoin(
      documentTypes,
      and(
        eq(documentTypes.tenantId, pipelineStageDocuments.tenantId),
        eq(documentTypes.id, pipelineStageDocuments.documentTypeId),
      ),
    )
    .where(
      and(
        eq(pipelineStageDocuments.tenantId, ctx.tenantId),
        inArray(pipelineStageDocuments.stageId, stageIds),
      ),
    )
    .orderBy(asc(documentTypes.position), asc(documentTypes.name));
  for (const row of rows) gates.set(row.stageId, [...(gates.get(row.stageId) ?? []), row.typeId]);
  return gates;
}

/** Every document type, for Settings. */
export async function listDocumentTypes(ctx: TenantContext): Promise<DocumentTypeRow[]> {
  requirePermission(ctx, 'settings.manage');
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: documentTypes.id,
        name: documentTypes.name,
        description: documentTypes.description,
        level: documentTypes.level,
        pipelineId: documentTypes.pipelineId,
        pipelineName: pipelines.name,
        isRequired: documentTypes.isRequired,
        isSensitive: documentTypes.isSensitive,
        isActive: documentTypes.isActive,
      })
      .from(documentTypes)
      .leftJoin(
        pipelines,
        and(
          eq(pipelines.tenantId, documentTypes.tenantId),
          eq(pipelines.id, documentTypes.pipelineId),
        ),
      )
      .where(eq(documentTypes.tenantId, ctx.tenantId))
      .orderBy(asc(documentTypes.position), asc(documentTypes.name))
      .limit(500),
  );
}

async function readRequirements(tx: Tx, ctx: TenantContext, where: SQL | undefined) {
  return tx
    .select({
      id: documentRequirements.id,
      typeId: documentRequirements.documentTypeId,
      typeName: documentTypes.name,
      level: documentTypes.level,
      position: documentTypes.position,
      isSensitive: documentTypes.isSensitive,
      itemId: documentRequirements.opportunityItemId,
      itemTitle: opportunityItems.title,
      itemPosition: opportunityItems.position,
      status: documentRequirements.status,
      expiresOn: documentRequirements.expiresOn,
      dueDate: documentRequirements.dueDate,
      notes: documentRequirements.notes,
      rejectionReason: documentRequirements.rejectionReason,
      verifiedByName: verifiers.fullName,
      verifiedAt: documentRequirements.verifiedAt,
    })
    .from(documentRequirements)
    .innerJoin(
      documentTypes,
      and(
        eq(documentTypes.tenantId, documentRequirements.tenantId),
        eq(documentTypes.id, documentRequirements.documentTypeId),
      ),
    )
    .leftJoin(
      opportunityItems,
      and(
        eq(opportunityItems.tenantId, documentRequirements.tenantId),
        eq(opportunityItems.id, documentRequirements.opportunityItemId),
      ),
    )
    .leftJoin(verifiers, eq(verifiers.id, documentRequirements.verifiedBy))
    .where(
      and(
        eq(documentRequirements.tenantId, ctx.tenantId),
        where,
        // A removed item's documents leave its checklist with it.
        or(isNull(documentRequirements.opportunityItemId), isNull(opportunityItems.deletedAt)),
      ),
    )
    .limit(500);
}

async function readFiles(tx: Tx, ctx: TenantContext, where: SQL | undefined) {
  return tx
    .select({
      id: documents.id,
      requirementId: documents.requirementId,
      fileName: documents.fileName,
      sizeBytes: documents.sizeBytes,
      uploadedByName: uploaders.fullName,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .leftJoin(uploaders, eq(uploaders.id, documents.uploadedBy))
    .where(and(eq(documents.tenantId, ctx.tenantId), isNull(documents.deletedAt), where))
    .orderBy(asc(documents.createdAt))
    .limit(1000);
}

/**
 * The types in use for a pipeline (every type when it is null). `isRequired` also covers a type
 * that a stage of the pipeline needs (ADR-106), which belongs on its checklists just the same.
 */
async function activeTypes(tx: Tx, ctx: TenantContext, pipelineId: string | null) {
  const gated =
    pipelineId === null
      ? sql<boolean>`false`
      : sql<boolean>`exists (
          select 1 from ${pipelineStageDocuments}
          join ${pipelineStages} on ${pipelineStages.tenantId} = ${pipelineStageDocuments.tenantId}
            and ${pipelineStages.id} = ${pipelineStageDocuments.stageId}
          where ${pipelineStageDocuments.tenantId} = ${documentTypes.tenantId}
            and ${pipelineStageDocuments.documentTypeId} = ${documentTypes.id}
            and ${pipelineStages.pipelineId} = ${pipelineId})`;
  return tx
    .select({
      id: documentTypes.id,
      name: documentTypes.name,
      level: documentTypes.level,
      isRequired: sql<boolean>`(${documentTypes.isRequired} or ${gated})`,
    })
    .from(documentTypes)
    .where(
      and(
        eq(documentTypes.tenantId, ctx.tenantId),
        eq(documentTypes.isActive, true),
        pipelineId === null
          ? undefined
          : or(isNull(documentTypes.pipelineId), eq(documentTypes.pipelineId, pipelineId)),
      ),
    )
    .orderBy(asc(documentTypes.position), asc(documentTypes.name))
    .limit(500);
}

/** For each document type, the active stages of a pipeline that need it (ADR-106). */
async function gateStagesByType(
  tx: Tx,
  ctx: TenantContext,
  pipelineId: string | null,
): Promise<Map<string, string[]>> {
  const byType = new Map<string, string[]>();
  if (!pipelineId) return byType;
  const rows = await tx
    .select({ typeId: pipelineStageDocuments.documentTypeId, stage: pipelineStages.name })
    .from(pipelineStageDocuments)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.tenantId, pipelineStageDocuments.tenantId),
        eq(pipelineStages.id, pipelineStageDocuments.stageId),
      ),
    )
    .where(
      and(
        eq(pipelineStageDocuments.tenantId, ctx.tenantId),
        eq(pipelineStages.pipelineId, pipelineId),
        eq(pipelineStages.isActive, true),
      ),
    )
    .orderBy(asc(pipelineStages.position));
  for (const row of rows) byType.set(row.typeId, [...(byType.get(row.typeId) ?? []), row.stage]);
  return byType;
}

function assemble(
  requirements: Awaited<ReturnType<typeof readRequirements>>,
  files: Awaited<ReturnType<typeof readFiles>>,
  gates: Map<string, string[]> = new Map(),
): Pick<Checklist, 'requirements' | 'looseFiles'> {
  const byRequirement = new Map<string, ChecklistFile[]>();
  const looseFiles: ChecklistFile[] = [];
  for (const { requirementId, ...file } of files) {
    if (requirementId) {
      byRequirement.set(requirementId, [...(byRequirement.get(requirementId) ?? []), file]);
    } else {
      looseFiles.push(file);
    }
  }
  const sorted = [...requirements].sort(
    (a, b) =>
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      (a.itemPosition ?? 0) - (b.itemPosition ?? 0) ||
      a.position - b.position ||
      a.typeName.localeCompare(b.typeName),
  );
  return {
    requirements: sorted.map((row) => ({
      id: row.id,
      typeName: row.typeName,
      level: row.level,
      isSensitive: row.isSensitive,
      itemId: row.itemId,
      itemTitle: row.itemTitle,
      status: row.status,
      expiresOn: row.expiresOn,
      dueDate: row.dueDate,
      notes: row.notes,
      rejectionReason: row.rejectionReason,
      verifiedByName: row.verifiedByName,
      verifiedAt: row.verifiedAt,
      files: byRequirement.get(row.id) ?? [],
      neededFor: gates.get(row.typeId) ?? [],
    })),
    looseFiles,
  };
}

/**
 * An opportunity's checklist (docs/database.md §6): its person's own documents, the
 * opportunity's, and each item's. A passport verified once shows as verified on every
 * opportunity of that person.
 */
export async function getOpportunityChecklist(
  ctx: TenantContext,
  opportunityId: string,
): Promise<Checklist> {
  requirePermission(ctx, 'documents.view');
  return withRls(ctx, async (tx) => {
    const { contactId } = await assertOpportunityVisible(tx, ctx, opportunityId);
    const [opportunity] = await tx
      .select({ pipelineId: opportunities.pipelineId })
      .from(opportunities)
      .where(and(eq(opportunities.tenantId, ctx.tenantId), eq(opportunities.id, opportunityId)))
      .limit(1);
    const [requirements, items, types, gates] = await Promise.all([
      readRequirements(
        tx,
        ctx,
        or(
          and(
            eq(documentRequirements.contactId, contactId),
            isNull(documentRequirements.opportunityId),
          ),
          eq(documentRequirements.opportunityId, opportunityId),
        ),
      ),
      tx
        .select({ id: opportunityItems.id, title: opportunityItems.title })
        .from(opportunityItems)
        .where(
          and(
            eq(opportunityItems.tenantId, ctx.tenantId),
            eq(opportunityItems.opportunityId, opportunityId),
            isNull(opportunityItems.deletedAt),
          ),
        )
        .orderBy(asc(opportunityItems.position))
        .limit(200),
      activeTypes(tx, ctx, opportunity?.pipelineId ?? null),
      gateStagesByType(tx, ctx, opportunity?.pipelineId ?? null),
    ]);
    const requirementIds = requirements.map((requirement) => requirement.id);
    const files = await readFiles(
      tx,
      ctx,
      or(
        requirementIds.length > 0 ? inArray(documents.requirementId, requirementIds) : sql`false`,
        and(eq(documents.opportunityId, opportunityId), isNull(documents.requirementId)),
      ),
    );

    const present = new Set(
      requirements.map((requirement) => `${requirement.typeId}:${requirement.itemId ?? ''}`),
    );
    const missingRequired = types
      .filter((type) => type.isRequired)
      .reduce((total, type) => {
        if (type.level !== 'item') return total + (present.has(`${type.id}:`) ? 0 : 1);
        return total + items.filter((item) => !present.has(`${type.id}:${item.id}`)).length;
      }, 0);

    return {
      ...assemble(requirements, files, gates),
      addableTypes: types
        .filter((type) => (type.level === 'item' ? items.length > 0 : !present.has(`${type.id}:`)))
        .map(({ id, name, level }) => ({ id, name, level })),
      missingRequired,
      items,
    };
  });
}

/** A person's own (contact-level) documents and the files loose on their record. */
export async function getContactChecklist(
  ctx: TenantContext,
  contactId: string,
): Promise<Checklist> {
  requirePermission(ctx, 'documents.view');
  return withRls(ctx, async (tx) => {
    await assertContactVisible(tx, ctx, contactId);
    const [requirements, types] = await Promise.all([
      readRequirements(
        tx,
        ctx,
        and(
          eq(documentRequirements.contactId, contactId),
          isNull(documentRequirements.opportunityId),
        ),
      ),
      activeTypes(tx, ctx, null),
    ]);
    const requirementIds = requirements.map((requirement) => requirement.id);
    const files = await readFiles(
      tx,
      ctx,
      or(
        requirementIds.length > 0 ? inArray(documents.requirementId, requirementIds) : sql`false`,
        and(
          eq(documents.contactId, contactId),
          isNull(documents.requirementId),
          isNull(documents.opportunityId),
        ),
      ),
    );
    const present = new Set(requirements.map((requirement) => requirement.typeId));
    return {
      ...assemble(requirements, files),
      addableTypes: types
        .filter((type) => type.level === 'contact' && !present.has(type.id))
        .map(({ id, name, level }) => ({ id, name, level })),
      missingRequired: 0,
      items: [],
    };
  });
}
