import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pipelineStageDocuments } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { savePipeline, saveStageRules } from '@/modules/crm-config/service';
import { getOpportunityChecklist } from '@/modules/documents/queries';
import { documentTypeFieldsSchema } from '@/modules/documents/schemas';
import {
  addDocumentType,
  decideRequirement,
  finishDocumentUpload,
  startDocumentUpload,
  syncChecklist,
} from '@/modules/documents/service';
import { createItem } from '@/modules/opportunities/item-service';
import { createItemSchema, createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity, moveStage } from '@/modules/opportunities/service';
import { createOrganizationSchema } from '@/modules/organizations/schemas';
import { createOrganization } from '@/modules/organizations/service';
import { loadPipelineConfig, type Stage } from '@/modules/pipelines/queries';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Documents as a stage gate (ADR-106): a stage can need documents verified or waived before an
// opportunity enters it, beside its required fields and checklist.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let mia: TenantContext;
/** Moves opportunities but holds no documents permission at all. */
let mover: TenantContext;
let other: { tenantId: string; userIds: string[]; ctx: TenantContext };
let stages: Stage[];
let types: { identity: string; agreement: string; order: string; elsewhere: string };
let organizationId: string;

const stage = (name: string) => {
  const found = stages.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no stage ${name}`);
  return found;
};

async function failure(run: () => Promise<unknown>): Promise<AppError> {
  // Some services refuse before returning a promise; both ways count.
  const error = await Promise.resolve()
    .then(run)
    .then(
      () => null,
      (caught: unknown) => caught,
    );
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

const rules = (id: string, documentTypeIds?: string[]) => ({
  id,
  ownerUserId: null,
  ownerTeamId: null,
  onEnter: 'notify' as const,
  requiredFields: [],
  checklist: [],
  requiresApproval: false,
  ...(documentTypeIds ? { documentTypeIds } : {}),
});

async function newCase(ctx: TenantContext, firstName: string, contactId?: string) {
  const contact =
    contactId ?? (await createContact(ctx, createContactSchema.parse({ firstName }))).id;
  const opportunity = await createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${firstName} case`, contactId: contact }),
  );
  return { contactId: contact, opportunityId: opportunity.id };
}

async function requirementOf(
  ctx: TenantContext,
  opportunityId: string,
  typeName: string,
  itemId: string | null = null,
) {
  const checklist = await getOpportunityChecklist(ctx, opportunityId);
  const found = checklist.requirements.find(
    (requirement) => requirement.typeName === typeName && requirement.itemId === itemId,
  );
  if (!found) throw new Error(`no ${typeName} on the checklist`);
  return found.id;
}

async function settle(
  ctx: TenantContext,
  requirementId: string,
  via: string,
  status: 'verified' | 'waived',
) {
  if (status === 'verified') {
    const base = {
      requirementId,
      contactId: null,
      opportunityId: null,
      viaOpportunityId: via,
      fileName: 'scan.pdf',
    };
    const ticket = await startDocumentUpload(ctx, { ...base, sizeBytes: PDF.length });
    await writeObject(ticket.path, PDF, 'application/pdf');
    await finishDocumentUpload(ctx, { ...base, path: ticket.path });
  }
  await decideRequirement(ctx, { id: requirementId, status, reason: null, viaOpportunityId: via });
}

const move = (ctx: TenantContext, id: string, stageName: string) =>
  moveStage(ctx, { id, stageId: stage(stageName).id, lostReasonId: null, lostReasonNote: null });

beforeAll(async () => {
  const a = await createWorkspace(`Gates Co ${stamp}`, mail('gate-owner'));
  tenantId = a.tenantId;
  const miaId = await addMember(tenantId, mail('gate-mia'), 'Mia Member', 'member');
  const moverId = await addMember(tenantId, mail('gate-mover'), 'Moe Mover', 'member');
  userIds = [a.ownerId, miaId, moverId];
  // The mover's role is a member's without any documents permission.
  await adminDb().execute(sql`
    with role as (
      insert into roles (tenant_id, key, name) values (${tenantId}, 'mover', 'Mover')
      returning id
    ), grants as (
      insert into role_permissions (tenant_id, role_id, permission, scope)
      select ${tenantId}, role.id, rp.permission, rp.scope
      from role, role_permissions rp
      join roles r on r.id = rp.role_id and r.key = 'member' and r.tenant_id = ${tenantId}
      where rp.tenant_id = ${tenantId} and rp.permission not like 'documents.%'
    )
    update tenant_memberships set role_id = (select id from role)
    where tenant_id = ${tenantId} and user_id = ${moverId}`);
  owner = await contextFor(a.ownerId, tenantId);
  mia = await contextFor(miaId, tenantId);
  mover = await contextFor(moverId, tenantId);

  await savePipeline(owner, {
    name: 'Line items',
    objectType: 'opportunity_item',
    leadType: null,
    description: null,
  });
  stages = (await withRls(owner, (tx) => loadPipelineConfig(tx, owner))).stages;
  const add = async (fields: Record<string, unknown>) =>
    (await addDocumentType(owner, documentTypeFieldsSchema.parse(fields))).id;
  const elsewherePipeline = await savePipeline(owner, {
    name: 'Second pipeline',
    objectType: 'opportunity',
    leadType: null,
    description: null,
  });
  types = {
    identity: await add({ name: 'Identity document', level: 'contact' }),
    agreement: await add({ name: 'Signed agreement', level: 'opportunity' }),
    order: await add({ name: 'Order confirmation', level: 'item' }),
    elsewhere: await add({
      name: 'Other pipeline form',
      level: 'opportunity',
      pipelineId: elsewherePipeline.id,
    }),
  };
  organizationId = (
    await createOrganization(owner, createOrganizationSchema.parse({ name: 'Northwind' }))
  ).id;

  const b = await createWorkspace(`Gates Elsewhere ${stamp}`, mail('gate-other'));
  other = {
    tenantId: b.tenantId,
    userIds: [b.ownerId],
    ctx: await contextFor(b.ownerId, b.tenantId),
  };
}, 60_000);

afterAll(async () => {
  await destroyWorkspace(tenantId, userIds);
  await destroyWorkspace(other.tenantId, other.userIds);
});

describe('setting document gates', () => {
  it('refuses gates where they cannot work', async () => {
    const first = stages[0]!;
    expect(
      (await failure(() => saveStageRules(owner, rules(first.id, [types.agreement])))).code,
    ).toBe('VALIDATION');
    const lost = stages.find((candidate) => candidate.category === 'lost')!;
    expect(
      (await failure(() => saveStageRules(owner, rules(lost.id, [types.agreement])))).code,
    ).toBe('VALIDATION');
    // A type kept for another pipeline, and one belonging to another business.
    const otherType = await addDocumentType(
      other.ctx,
      documentTypeFieldsSchema.parse({ name: 'Theirs', level: 'contact' }),
    );
    for (const id of [types.elsewhere, otherType.id]) {
      const error = await failure(() => saveStageRules(owner, rules(stage('Qualified').id, [id])));
      expect(error.code).toBe('VALIDATION');
    }
  });

  it('refuses gates on item stages', async () => {
    const items = await withRls(owner, (tx) =>
      loadPipelineConfig(tx, owner, null, 'opportunity_item'),
    );
    const error = await failure(() =>
      saveStageRules(owner, rules(items.stages[1]!.id, [types.order])),
    );
    expect(error.code).toBe('VALIDATION');
  });

  it('needs settings.manage, in the service and in the database', async () => {
    expect(
      (await failure(() => saveStageRules(mia, rules(stage('Qualified').id, [types.agreement]))))
        .code,
    ).toBe('FORBIDDEN');
    const refused = await withRls(mia, (tx) =>
      tx.insert(pipelineStageDocuments).values({
        tenantId,
        stageId: stage('Qualified').id,
        documentTypeId: types.agreement,
      }),
    ).then(
      () => false,
      () => true,
    );
    expect(refused).toBe(true);
  });

  it('saves gates with an audit row, and leaves them alone when not sent', async () => {
    await saveStageRules(owner, rules(stage('Contacted').id, [types.identity]));
    await saveStageRules(owner, rules(stage('Qualified').id, [types.agreement, types.order]));
    // Saving other rules without the field keeps the gates.
    await saveStageRules(owner, { ...rules(stage('Qualified').id), requiresApproval: false });
    stages = (await withRls(owner, (tx) => loadPipelineConfig(tx, owner))).stages;
    expect(stage('Contacted').requiredDocumentTypeIds).toEqual([types.identity]);
    expect([...stage('Qualified').requiredDocumentTypeIds].sort()).toEqual(
      [types.agreement, types.order].sort(),
    );
    const audits = (await adminDb().execute(sql`
      select changes from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'pipeline_stage'
        and entity_id = ${stage('Qualified').id}`)) as unknown as {
      changes: Record<string, unknown>;
    }[];
    expect(audits.some((row) => 'documentTypeIds' in (row.changes ?? {}))).toBe(true);
  });

  it('is not visible to another business, nor with Checklists switched off', async () => {
    const theirs = await withRls(other.ctx, (tx) => tx.select().from(pipelineStageDocuments));
    expect(theirs).toHaveLength(0);
    await adminDb().execute(
      sql`update tenants set features = array_remove(features, 'checklists') where id = ${tenantId}`,
    );
    try {
      const switchedOff = await withRls(owner, (tx) => tx.select().from(pipelineStageDocuments));
      expect(switchedOff).toHaveLength(0);
    } finally {
      await adminDb().execute(
        sql`update tenants set features = array_append(features, 'checklists') where id = ${tenantId}`,
      );
    }
  });
});

describe('moving through a document gate', () => {
  it('puts gated documents on new checklists', async () => {
    const record = await newCase(mia, 'Ana');
    const checklist = await getOpportunityChecklist(mia, record.opportunityId);
    const names = checklist.requirements.map((requirement) => requirement.typeName);
    expect(names).toEqual(expect.arrayContaining(['Identity document', 'Signed agreement']));
    // The type kept for the other pipeline is not needed here.
    expect(names).not.toContain('Other pipeline form');
  });

  it('blocks the move until the document is verified, and says why', async () => {
    const record = await newCase(mia, 'Bo');
    const identity = await requirementOf(mia, record.opportunityId, 'Identity document');
    const blocked = await failure(() => move(mia, record.opportunityId, 'Contacted'));
    expect(blocked.code).toBe('VALIDATION');
    expect(blocked.message).toBe(
      'Before moving to Contacted, verify or waive: Identity document (not received yet).',
    );

    const base = {
      requirementId: identity,
      contactId: null,
      opportunityId: null,
      viaOpportunityId: record.opportunityId,
      fileName: 'id.pdf',
    };
    const ticket = await startDocumentUpload(mia, { ...base, sizeBytes: PDF.length });
    await writeObject(ticket.path, PDF, 'application/pdf');
    await finishDocumentUpload(mia, { ...base, path: ticket.path });
    expect((await failure(() => move(mia, record.opportunityId, 'Contacted'))).message).toContain(
      'Identity document (waiting to be verified)',
    );

    await decideRequirement(owner, {
      id: identity,
      status: 'verified',
      reason: null,
      viaOpportunityId: record.opportunityId,
    });
    await expect(move(mia, record.opportunityId, 'Contacted')).resolves.toMatchObject({
      pendingApproval: false,
    });
  });

  it('counts a person’s document verified on another of their opportunities', async () => {
    const first = await newCase(mia, 'Cy');
    await settle(
      owner,
      await requirementOf(owner, first.opportunityId, 'Identity document'),
      first.opportunityId,
      'verified',
    );
    const second = await newCase(mia, 'Cy', first.contactId);
    await expect(move(mia, second.opportunityId, 'Contacted')).resolves.toBeTruthy();
  });

  it('lets a waived document through, checks every live item, and skips lost ones', async () => {
    const record = await newCase(owner, 'Di');
    await settle(
      owner,
      await requirementOf(owner, record.opportunityId, 'Identity document'),
      record.opportunityId,
      'waived',
    );
    await move(owner, record.opportunityId, 'Contacted');
    const first = await createItem(
      owner,
      createItemSchema.parse({
        opportunityId: record.opportunityId,
        organizationId,
        title: 'Part A',
      }),
    );
    const second = await createItem(
      owner,
      createItemSchema.parse({
        opportunityId: record.opportunityId,
        organizationId,
        title: 'Part B',
      }),
    );
    await settle(
      owner,
      await requirementOf(owner, record.opportunityId, 'Signed agreement'),
      record.opportunityId,
      'verified',
    );
    await settle(
      owner,
      await requirementOf(owner, record.opportunityId, 'Order confirmation', first.id),
      record.opportunityId,
      'verified',
    );
    const blocked = await failure(() => move(owner, record.opportunityId, 'Qualified'));
    expect(blocked.message).toBe(
      'Before moving to Qualified, verify or waive: Order confirmation for Part B (not received yet).',
    );
    // An item that is lost no longer holds its opportunity back.
    await adminDb().execute(sql`
      update opportunity_items set status = 'lost', closed_at = now(),
        lost_reason_id = (select id from lost_reasons where tenant_id = ${tenantId} limit 1)
      where id = ${second.id}`);
    await expect(move(owner, record.opportunityId, 'Qualified')).resolves.toBeTruthy();
  });

  it('tells someone who cannot see documents what blocks the move, and nothing more', async () => {
    const record = await newCase(mover, 'Ed');
    const blocked = await failure(() => move(mover, record.opportunityId, 'Contacted'));
    expect(blocked.code).toBe('VALIDATION');
    expect(blocked.message).toContain('Identity document');
    await expect(getOpportunityChecklist(mover, record.opportunityId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('opening in a later stage passes that stage’s gate', async () => {
    const record = await newCase(owner, 'Fay');
    await settle(
      owner,
      await requirementOf(owner, record.opportunityId, 'Identity document'),
      record.opportunityId,
      'verified',
    );

    const gil = await createContact(owner, createContactSchema.parse({ firstName: 'Gil' }));
    const blockedOpen = await failure(() =>
      createOpportunity(
        owner,
        createOpportunitySchema.parse({
          name: 'Started late',
          contactId: gil.id,
          stageId: stage('Contacted').id,
        }),
      ),
    );
    expect(blockedOpen.message).toContain('Before moving to Contacted');
    // The person's identity document is already verified, so they may start in Contacted.
    await expect(
      createOpportunity(
        owner,
        createOpportunitySchema.parse({
          name: 'Second for Fay',
          contactId: record.contactId,
          stageId: stage('Contacted').id,
        }),
      ),
    ).resolves.toBeTruthy();
  });

  it('moves back into a gated stage without its documents', async () => {
    const record = await newCase(owner, 'Hal');
    const identity = await requirementOf(owner, record.opportunityId, 'Identity document');
    await settle(owner, identity, record.opportunityId, 'waived');
    await move(owner, record.opportunityId, 'Contacted');
    await decideRequirement(owner, {
      id: identity,
      status: 'pending',
      reason: null,
      viaOpportunityId: record.opportunityId,
    });
    await expect(move(owner, record.opportunityId, 'New')).resolves.toBeTruthy();
    // Forward again is gated once more.
    expect((await failure(() => move(owner, record.opportunityId, 'Contacted'))).code).toBe(
      'VALIDATION',
    );
  });

  it('offers to add gated documents to checklists opened before the gate', async () => {
    const record = await newCase(owner, 'Ivy');
    const late = await addDocumentType(
      owner,
      documentTypeFieldsSchema.parse({ name: 'Late form', level: 'opportunity' }),
    );
    await saveStageRules(owner, rules(stage('Proposal').id, [late.id]));
    const before = await getOpportunityChecklist(owner, record.opportunityId);
    expect(before.missingRequired).toBeGreaterThan(0);
    await syncChecklist(owner, { opportunityId: record.opportunityId });
    const after = await getOpportunityChecklist(owner, record.opportunityId);
    expect(after.requirements.map((requirement) => requirement.typeName)).toContain('Late form');
  });
});
