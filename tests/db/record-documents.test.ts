import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { createContactSchema } from '@/modules/contacts/schemas';
import { anonymizeContact, mergeContacts } from '@/modules/contacts/privacy';
import { createContact } from '@/modules/contacts/service';
import { savePipeline } from '@/modules/crm-config/service';
import { getContactChecklist, getOpportunityChecklist } from '@/modules/documents/queries';
import { documentTypeFieldsSchema } from '@/modules/documents/schemas';
import {
  addDocumentType,
  addRequirement,
  decideRequirement,
  finishDocumentUpload,
  getDocumentDownloadUrl,
  removeDocument,
  startDocumentUpload,
  syncChecklist,
  updateDocumentType,
  updateRequirement,
} from '@/modules/documents/service';
import type { Checklist } from '@/modules/documents/types';
import { sweepTenant } from '@/modules/notifications/alerts';
import { createItem } from '@/modules/opportunities/item-service';
import { createItemSchema, createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity } from '@/modules/opportunities/service';
import { createOrganizationSchema } from '@/modules/organizations/schemas';
import { createOrganization } from '@/modules/organizations/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { readObject, writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Milestone 10 (docs/roadmap.md): document types at each level, checklists, upload by signed
// ticket, verify and reject, expiry, audited download. Done when a document verified once counts
// everywhere it is required.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let userIds: string[];
/** Admin: every permission. */
let owner: TenantContext;
/** Member: own records only; views, uploads and downloads, but does not verify or delete. */
let mia: TenantContext;
let max: TenantContext;
/** A clerk who sees every record and uploads, but may not download sensitive files or verify. */
let clerk: TenantContext;
let other: { tenantId: string; userIds: string[]; ctx: TenantContext };
let types: { passport: string; agreement: string; offer: string; photo: string };
let organizationId: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

/** Drizzle wraps driver errors, so the Postgres message lives on `cause`. */
async function rejection(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const wrapped = error as { message?: string; cause?: { message?: string } };
    return `${wrapped.message ?? ''} ${wrapped.cause?.message ?? ''}`;
  }
  throw new Error('expected the query to be rejected');
}

async function newCase(ctx: TenantContext, firstName: string, contactId?: string) {
  const contact =
    contactId ?? (await createContact(ctx, createContactSchema.parse({ firstName }))).id;
  const opportunity = await createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${firstName} case`, contactId: contact }),
  );
  return { contactId: contact, opportunityId: opportunity.id };
}

const find = (checklist: Checklist, typeName: string, itemId: string | null = null) => {
  const found = checklist.requirements.find(
    (requirement) => requirement.typeName === typeName && requirement.itemId === itemId,
  );
  if (!found) throw new Error(`no ${typeName} on the checklist`);
  return found;
};

/** Uploads through the real two-step flow: ticket, bytes into storage, then finish. */
async function upload(
  ctx: TenantContext,
  target: { requirementId?: string; contactId?: string; opportunityId?: string; via?: string },
  fileName = 'scan.pdf',
  bytes: Buffer = PDF,
) {
  const base = {
    requirementId: target.requirementId ?? null,
    contactId: target.contactId ?? null,
    opportunityId: target.opportunityId ?? null,
    viaOpportunityId: target.via ?? null,
    fileName,
  };
  const ticket = await startDocumentUpload(ctx, { ...base, sizeBytes: bytes.length });
  await writeObject(ticket.path, bytes, 'application/pdf');
  return {
    ...(await finishDocumentUpload(ctx, { ...base, path: ticket.path })),
    path: ticket.path,
  };
}

const decide = (
  ctx: TenantContext,
  id: string,
  status: 'verified' | 'rejected' | 'waived' | 'pending',
  extra: { reason?: string; via?: string } = {},
) =>
  decideRequirement(ctx, {
    id,
    status,
    reason: extra.reason ?? null,
    viaOpportunityId: extra.via ?? null,
  });

beforeAll(async () => {
  const a = await createWorkspace(`Docs Co ${stamp}`, mail('docs-owner'));
  tenantId = a.tenantId;
  const miaId = await addMember(tenantId, mail('docs-mia'), 'Mia Member', 'member');
  const maxId = await addMember(tenantId, mail('docs-max'), 'Max Member', 'member');
  const clerkId = await addMember(tenantId, mail('docs-clerk'), 'Cleo Clerk', 'member');
  userIds = [a.ownerId, miaId, maxId, clerkId];
  await adminDb().execute(sql`
    with role as (
      insert into roles (tenant_id, key, name) values (${tenantId}, 'clerk', 'Clerk')
      returning id
    )
    insert into role_permissions (tenant_id, role_id, permission, scope)
    select ${tenantId}, role.id, p.permission, p.scope::permission_scope
    from role, (values ('contacts.view', 'all'), ('opportunities.view', 'all'),
                       ('documents.view', 'all'), ('documents.upload', 'all'))
      as p(permission, scope)`);
  await adminDb().execute(sql`
    update tenant_memberships set role_id = (
      select id from roles where tenant_id = ${tenantId} and key = 'clerk')
    where tenant_id = ${tenantId} and user_id = ${clerkId}`);

  owner = await contextFor(a.ownerId, tenantId);
  mia = await contextFor(miaId, tenantId);
  max = await contextFor(maxId, tenantId);
  clerk = await contextFor(clerkId, tenantId);

  await savePipeline(owner, {
    name: 'Line items',
    objectType: 'opportunity_item',
    leadType: null,
    description: null,
  });
  organizationId = (
    await createOrganization(owner, createOrganizationSchema.parse({ name: 'Northwind Partner' }))
  ).id;

  const add = (fields: Record<string, unknown>) =>
    addDocumentType(owner, documentTypeFieldsSchema.parse(fields));
  types = {
    passport: (await add({ name: 'Passport', level: 'contact', isRequired: true })).id,
    agreement: (await add({ name: 'Service agreement', level: 'opportunity', isRequired: true }))
      .id,
    offer: (await add({ name: 'Order confirmation', level: 'item', isRequired: true })).id,
    photo: (await add({ name: 'Photo', level: 'contact', isSensitive: false })).id,
  };

  const b = await createWorkspace(`Docs Other ${stamp}`, mail('docs-other'));
  other = {
    tenantId: b.tenantId,
    userIds: [b.ownerId],
    ctx: await contextFor(b.ownerId, b.tenantId),
  };
}, 120_000);

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, userIds);
  if (other) await destroyWorkspace(other.tenantId, other.userIds);
}, 60_000);

describe('document types', () => {
  it('are configured with settings.manage only, with unique names', async () => {
    await expectCode(
      () =>
        addDocumentType(mia, documentTypeFieldsSchema.parse({ name: 'Visa', level: 'contact' })),
      'FORBIDDEN',
    );
    await expectCode(
      () =>
        addDocumentType(
          owner,
          documentTypeFieldsSchema.parse({ name: 'passport', level: 'contact' }),
        ),
      'DUPLICATE',
    );
    // The database refuses a member who writes past the service.
    await withRls(mia, (tx) =>
      tx.execute(sql`update document_types set name = 'Hacked' where id = ${types.passport}`),
    );
    const [row] = (await adminDb().execute(
      sql`select name from document_types where id = ${types.passport}`,
    )) as unknown as { name: string }[];
    expect(row?.name).toBe('Passport');
  });
});

describe('checklists', () => {
  it('fill in the required documents when an opportunity opens and when an item is added', async () => {
    const deal = await newCase(owner, 'Avery');
    let checklist = await getOpportunityChecklist(owner, deal.opportunityId);
    expect(checklist.requirements.map((r) => [r.typeName, r.level, r.status])).toEqual([
      ['Passport', 'contact', 'pending'],
      ['Service agreement', 'opportunity', 'pending'],
    ]);

    const item = await createItem(
      owner,
      createItemSchema.parse({
        opportunityId: deal.opportunityId,
        organizationId,
        title: 'Line A',
      }),
    );
    checklist = await getOpportunityChecklist(owner, deal.opportunityId);
    expect(find(checklist, 'Order confirmation', item.id).itemTitle).toBe('Line A');
    expect(checklist.missingRequired).toBe(0);
    // A type not required is offered, not added.
    expect(checklist.addableTypes.map((type) => type.name)).toContain('Photo');
  });

  it('counts a document verified once on every opportunity of that person', async () => {
    const first = await newCase(owner, 'Blake');
    const second = await newCase(owner, 'Blake', first.contactId);

    const passport = find(await getOpportunityChecklist(owner, first.opportunityId), 'Passport');
    // The verifier must see a file first.
    await expectCode(() => decide(owner, passport.id, 'verified'), 'CONFLICT');
    await upload(owner, { requirementId: passport.id, via: first.opportunityId }, 'passport.pdf');
    expect(find(await getOpportunityChecklist(owner, first.opportunityId), 'Passport').status).toBe(
      'received',
    );
    await decide(owner, passport.id, 'verified', { via: first.opportunityId });

    const onSecond = find(await getOpportunityChecklist(owner, second.opportunityId), 'Passport');
    expect(onSecond.id).toBe(passport.id);
    expect(onSecond.status).toBe('verified');
    expect(onSecond.verifiedByName).toBe(`Docs Co ${stamp} Owner`);
    expect(onSecond.verifiedAt).not.toBeNull();
    expect(onSecond.files.map((file) => file.fileName)).toEqual(['passport.pdf']);
    // Each opportunity still has its own agreement.
    expect(
      find(await getOpportunityChecklist(owner, second.opportunityId), 'Service agreement').id,
    ).not.toBe(
      find(await getOpportunityChecklist(owner, first.opportunityId), 'Service agreement').id,
    );
    // And the contact's own page shows the same passport.
    expect(find(await getContactChecklist(owner, first.contactId), 'Passport').status).toBe(
      'verified',
    );

    const [rows] = (await adminDb().execute(sql`
      select count(*)::int as n from document_requirements
      where contact_id = ${first.contactId} and document_type_id = ${types.passport}`)) as unknown as {
      n: number;
    }[];
    expect(rows?.n).toBe(1);
  });

  it('records a rejection with its reason, and a new file sends it back for checking', async () => {
    const deal = await newCase(owner, 'Casey');
    const agreement = find(
      await getOpportunityChecklist(owner, deal.opportunityId),
      'Service agreement',
    );
    await upload(owner, { requirementId: agreement.id }, 'agreement.pdf');
    await expectCode(() => decide(owner, agreement.id, 'rejected'), 'VALIDATION');
    await decide(owner, agreement.id, 'rejected', { reason: 'Not signed' });
    let row = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Service agreement');
    expect([row.status, row.rejectionReason]).toEqual(['rejected', 'Not signed']);

    await upload(owner, { requirementId: agreement.id }, 'agreement-signed.pdf');
    row = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Service agreement');
    expect([row.status, row.rejectionReason, row.verifiedByName]).toEqual(['received', null, null]);
    expect(row.files).toHaveLength(2);
  });

  it('keeps expiry, due date and notes, and waives what is not needed', async () => {
    const deal = await newCase(owner, 'Drew');
    const passport = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Passport');
    await updateRequirement(owner, {
      id: passport.id,
      expiresOn: '2027-03-01',
      dueDate: '2026-12-20',
      notes: 'Renewal in progress',
      viaOpportunityId: deal.opportunityId,
    });
    await decide(owner, passport.id, 'waived', { via: deal.opportunityId });
    const row = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Passport');
    expect([row.expiresOn, row.dueDate, row.notes, row.status]).toEqual([
      '2027-03-01',
      '2026-12-20',
      'Renewal in progress',
      'waived',
    ]);
  });

  it('adds required types made after an opportunity opened, once asked', async () => {
    const deal = await newCase(owner, 'Emery');
    const late = await addDocumentType(
      owner,
      documentTypeFieldsSchema.parse({ name: 'Proof of address', level: 'contact' }),
    );
    await updateDocumentType(owner, {
      id: late.id,
      name: 'Proof of address',
      description: null,
      level: 'contact',
      pipelineId: null,
      isRequired: true,
      isSensitive: true,
      isActive: true,
    });
    expect((await getOpportunityChecklist(owner, deal.opportunityId)).missingRequired).toBe(1);
    expect(await syncChecklist(owner, { opportunityId: deal.opportunityId })).toEqual({ added: 1 });
    expect((await getOpportunityChecklist(owner, deal.opportunityId)).missingRequired).toBe(0);
    // A type on checklists keeps its level.
    await expectCode(
      () =>
        updateDocumentType(owner, {
          id: late.id,
          name: 'Proof of address',
          description: null,
          level: 'opportunity',
          pipelineId: null,
          isRequired: true,
          isSensitive: true,
          isActive: false,
        }),
      'CONFLICT',
    );
    await updateDocumentType(owner, {
      id: late.id,
      name: 'Proof of address',
      description: null,
      level: 'contact',
      pipelineId: null,
      isRequired: false,
      isSensitive: true,
      isActive: false,
    });
  });

  it('adds a type by hand once, and refuses it twice', async () => {
    const deal = await newCase(owner, 'Finley');
    await addRequirement(owner, {
      documentTypeId: types.photo,
      contactId: null,
      opportunityId: null,
      opportunityItemId: null,
      viaOpportunityId: deal.opportunityId,
    });
    await expectCode(
      () =>
        addRequirement(owner, {
          documentTypeId: types.photo,
          contactId: deal.contactId,
          opportunityId: null,
          opportunityItemId: null,
          viaOpportunityId: null,
        }),
      'CONFLICT',
    );
  });
});

describe('files', () => {
  it('refuses kinds of file it does not take, and a file that is not what its name says', async () => {
    const deal = await newCase(owner, 'Gray');
    const passport = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Passport');
    await expectCode(
      () =>
        startDocumentUpload(owner, {
          requirementId: passport.id,
          contactId: null,
          opportunityId: null,
          viaOpportunityId: deal.opportunityId,
          fileName: 'run-me.exe',
          sizeBytes: 10,
        }),
      'VALIDATION',
    );
    const ticket = await startDocumentUpload(owner, {
      requirementId: passport.id,
      contactId: null,
      opportunityId: null,
      viaOpportunityId: deal.opportunityId,
      fileName: 'fake.pdf',
      sizeBytes: 30,
    });
    expect(ticket.path).toMatch(
      new RegExp(`^${tenantId}/contacts/${deal.contactId}/[0-9a-f-]{36}\\.pdf$`),
    );
    await writeObject(ticket.path, Buffer.from('<html>not a pdf</html>'), 'application/pdf');
    await expectCode(
      () =>
        finishDocumentUpload(owner, {
          requirementId: passport.id,
          contactId: null,
          opportunityId: null,
          viaOpportunityId: deal.opportunityId,
          fileName: 'fake.pdf',
          path: ticket.path,
        }),
      'VALIDATION',
    );
    expect(await readObject(ticket.path)).toBeNull();
    // A path the server did not issue for this person is refused.
    await expectCode(
      () =>
        finishDocumentUpload(owner, {
          requirementId: passport.id,
          contactId: null,
          opportunityId: null,
          viaOpportunityId: deal.opportunityId,
          fileName: 'x.pdf',
          path: `${tenantId}/library/elsewhere.pdf`,
        }),
      'VALIDATION',
    );
  });

  it('audits every download, and needs documents.download for a sensitive type', async () => {
    const deal = await newCase(owner, 'Harper');
    const passport = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Passport');
    const file = await upload(clerk, { requirementId: passport.id, via: deal.opportunityId });
    const loose = await upload(owner, { opportunityId: deal.opportunityId }, 'misc.pdf');
    const photo = await addRequirement(owner, {
      documentTypeId: types.photo,
      contactId: deal.contactId,
      opportunityId: null,
      opportunityItemId: null,
      viaOpportunityId: null,
    });
    const photoFile = await upload(owner, { requirementId: photo.id }, 'face.pdf');

    expect(
      (await getDocumentDownloadUrl(owner, { id: file.id, viaOpportunityId: deal.opportunityId }))
        .url,
    ).toContain('/storage/v1/object/sign/documents/');
    // The clerk uploaded the passport but may not download it, nor a loose file (no type).
    await expectCode(
      () => getDocumentDownloadUrl(clerk, { id: file.id, viaOpportunityId: deal.opportunityId }),
      'FORBIDDEN',
    );
    await expectCode(
      () => getDocumentDownloadUrl(clerk, { id: loose.id, viaOpportunityId: null }),
      'FORBIDDEN',
    );
    // A type marked not sensitive needs documents.view only.
    await getDocumentDownloadUrl(clerk, { id: photoFile.id, viaOpportunityId: null });

    const [audited] = (await adminDb().execute(sql`
      select count(*)::int as n from audit_logs
      where tenant_id = ${tenantId} and action = 'download' and entity_type = 'document'
        and entity_id in (${file.id}, ${photoFile.id})`)) as unknown as { n: number }[];
    expect(audited?.n).toBe(2);
  });

  it('takes a file out with documents.delete only, and an emptied requirement goes back to pending', async () => {
    const deal = await newCase(owner, 'Indy');
    const agreement = find(
      await getOpportunityChecklist(owner, deal.opportunityId),
      'Service agreement',
    );
    const file = await upload(owner, { requirementId: agreement.id }, 'agreement.pdf');
    await expectCode(
      () => removeDocument(clerk, { id: file.id, viaOpportunityId: null }),
      'FORBIDDEN',
    );
    await removeDocument(owner, { id: file.id, viaOpportunityId: null });
    const row = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Service agreement');
    expect([row.status, row.files.length]).toEqual(['pending', 0]);
    // A removed file cannot be brought back, even by the database's owner role.
    const message = await rejection(() =>
      adminDb().execute(
        sql`update documents set deleted_at = null, deleted_by = null where id = ${file.id}`,
      ),
    );
    expect(message).toMatch(/cannot be brought back/);
  });
});

describe('who may decide', () => {
  it('lets only documents.verify verify, reject, waive or reopen, in the service and the database', async () => {
    const deal = await newCase(mia, 'Jules');
    const passport = find(await getOpportunityChecklist(mia, deal.opportunityId), 'Passport');
    await upload(mia, { requirementId: passport.id, via: deal.opportunityId });
    await expectCode(
      () => decide(mia, passport.id, 'verified', { via: deal.opportunityId }),
      'FORBIDDEN',
    );

    // Past the service: the guard trigger refuses, and the decision columns are not writable.
    const refused = await rejection(() =>
      withRls(mia, (tx) =>
        tx.execute(
          sql`update document_requirements set status = 'verified' where id = ${passport.id}`,
        ),
      ),
    );
    expect(refused).toMatch(/documents\.verify/);
    const denied = await rejection(() =>
      withRls(mia, (tx) =>
        tx.execute(
          sql`update document_requirements set verified_by = ${mia.userId} where id = ${passport.id}`,
        ),
      ),
    );
    expect(denied).toMatch(/permission denied/i);

    // Someone who verifies is stamped by the database, whatever they send.
    await withRls(owner, (tx) =>
      tx.execute(
        sql`update document_requirements set status = 'verified' where id = ${passport.id}`,
      ),
    );
    const [row] = (await adminDb().execute(
      sql`select status, verified_by from document_requirements where id = ${passport.id}`,
    )) as unknown as { status: string; verified_by: string }[];
    expect(row).toEqual({ status: 'verified', verified_by: owner.userId });
  });

  it('does not let a member verify by inserting a decided row', async () => {
    const { contactId } = await newCase(mia, 'Kai');
    const refused = await rejection(() =>
      withRls(mia, (tx) =>
        tx.execute(sql`insert into document_requirements (tenant_id, document_type_id, contact_id, status)
                       values (${tenantId}, ${types.photo}, ${contactId}, 'waived')`),
      ),
    );
    expect(refused).toMatch(/documents\.verify/);
  });
});

describe('access', () => {
  it('hides a colleague’s records from someone who sees only their own (cross-owner)', async () => {
    const deal = await newCase(max, 'Logan');
    const passport = find(await getOpportunityChecklist(max, deal.opportunityId), 'Passport');
    const file = await upload(max, { requirementId: passport.id, via: deal.opportunityId });

    await expectCode(() => getOpportunityChecklist(mia, deal.opportunityId), 'NOT_FOUND');
    await expectCode(() => getContactChecklist(mia, deal.contactId), 'NOT_FOUND');
    await expectCode(
      () => getDocumentDownloadUrl(mia, { id: file.id, viaOpportunityId: deal.opportunityId }),
      'NOT_FOUND',
    );
    await expectCode(
      () =>
        startDocumentUpload(mia, {
          requirementId: passport.id,
          contactId: null,
          opportunityId: null,
          viaOpportunityId: null,
          fileName: 'x.pdf',
          sizeBytes: 10,
        }),
      'NOT_FOUND',
    );

    // Mia's own opportunity does not open the door to another person's documents.
    const own = await newCase(mia, 'Morgan');
    await expectCode(
      () => getDocumentDownloadUrl(mia, { id: file.id, viaOpportunityId: own.opportunityId }),
      'NOT_FOUND',
    );
    await expectCode(
      () => decide(owner, passport.id, 'waived', { via: own.opportunityId }),
      'NOT_FOUND',
    );
  });

  it('never shows another business’s documents (cross-tenant)', async () => {
    const deal = await newCase(owner, 'Noor');
    const passport = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Passport');
    const file = await upload(owner, { requirementId: passport.id, via: deal.opportunityId });

    await expectCode(() => getOpportunityChecklist(other.ctx, deal.opportunityId), 'NOT_FOUND');
    await expectCode(
      () => getDocumentDownloadUrl(other.ctx, { id: file.id, viaOpportunityId: null }),
      'NOT_FOUND',
    );
    await expectCode(() => decide(other.ctx, passport.id, 'verified'), 'NOT_FOUND');
    for (const table of ['documents', 'document_requirements', 'document_types']) {
      const rows = (await withRls(other.ctx, (tx) =>
        tx.execute(
          sql`select count(*)::int as n from ${sql.identifier(table)} where tenant_id = ${tenantId}`,
        ),
      )) as unknown as { n: number }[];
      expect({ table, n: rows[0]?.n }).toEqual({ table, n: 0 });
    }
    const refused = await rejection(() =>
      withRls(other.ctx, (tx) =>
        tx.execute(sql`insert into documents (tenant_id, contact_id, file_name, storage_path, mime_type, size_bytes, uploaded_by)
                       values (${tenantId}, ${deal.contactId}, 'x.pdf', ${`${tenantId}/contacts/${deal.contactId}/x.pdf`},
                               'application/pdf', 10, ${other.ctx.userId})`),
      ),
    );
    expect(refused).toMatch(/row-level security|violates foreign key/i);
  });

  it('shows nothing to someone without documents.view, even reading the tables directly', async () => {
    await adminDb().execute(sql`
      delete from role_permissions where tenant_id = ${tenantId} and permission = 'documents.view'
        and role_id = (select id from roles where tenant_id = ${tenantId} and key = 'clerk')`);
    const blind = await contextFor(clerk.userId, tenantId);
    const deal = await newCase(owner, 'Oakley');
    await expectCode(() => getOpportunityChecklist(blind, deal.opportunityId), 'FORBIDDEN');
    const rows = (await withRls(blind, (tx) =>
      tx.execute(sql`select count(*)::int as n from document_requirements`),
    )) as unknown as { n: number }[];
    expect(rows[0]?.n).toBe(0);
    await adminDb().execute(sql`
      insert into role_permissions (tenant_id, role_id, permission, scope)
      select ${tenantId}, id, 'documents.view', 'all' from roles
      where tenant_id = ${tenantId} and key = 'clerk'`);
  });

  it('hides every document while the CRM feature is switched off', async () => {
    await adminDb().execute(
      sql`update tenants set features = array_remove(features, 'checklists') where id = ${tenantId}`,
    );
    try {
      const rows = (await withRls(owner, (tx) =>
        tx.execute(sql`select count(*)::int as n from documents`),
      )) as unknown as { n: number }[];
      expect(rows[0]?.n).toBe(0);
    } finally {
      await adminDb().execute(
        sql`update tenants set features = array_append(features, 'checklists') where id = ${tenantId}`,
      );
    }
  });
});

describe('merging and erasing people', () => {
  it('brings a duplicate’s documents across, keeping the better-placed decision', async () => {
    const keep = await newCase(owner, 'Parker');
    const drop = await newCase(owner, 'Parker');
    const keepPassport = find(await getOpportunityChecklist(owner, keep.opportunityId), 'Passport');
    const dropPassport = find(await getOpportunityChecklist(owner, drop.opportunityId), 'Passport');
    await upload(owner, { requirementId: dropPassport.id, via: drop.opportunityId }, 'old.pdf');
    await decide(owner, dropPassport.id, 'verified', { via: drop.opportunityId });
    await upload(owner, { requirementId: keepPassport.id, via: keep.opportunityId }, 'new.pdf');

    await mergeContacts(owner, { keepId: keep.contactId, dropId: drop.contactId });
    const merged = await getContactChecklist(owner, keep.contactId);
    const passport = find(merged, 'Passport');
    expect(passport.status).toBe('verified');
    expect(passport.files.map((file) => file.fileName).sort()).toEqual(['new.pdf', 'old.pdf']);
    expect(merged.requirements.filter((r) => r.typeName === 'Passport')).toHaveLength(1);
    // The duplicate's opportunity moved with it and still finds the passport.
    expect(find(await getOpportunityChecklist(owner, drop.opportunityId), 'Passport').id).toBe(
      passport.id,
    );
  });

  it('deletes an erased person’s files from the records and from storage', async () => {
    const deal = await newCase(owner, 'Quinn');
    const passport = find(await getOpportunityChecklist(owner, deal.opportunityId), 'Passport');
    const file = await upload(owner, { requirementId: passport.id, via: deal.opportunityId });
    await updateRequirement(owner, {
      id: passport.id,
      expiresOn: null,
      dueDate: null,
      notes: 'Their passport number is in the scan',
      viaOpportunityId: deal.opportunityId,
    });

    await anonymizeContact(owner, deal.contactId);
    const [left] = (await adminDb().execute(
      sql`select count(*)::int as n from documents where contact_id = ${deal.contactId}`,
    )) as unknown as { n: number }[];
    expect(left?.n).toBe(0);
    expect(await readObject(file.path)).toBeNull();
    const [requirement] = (await adminDb().execute(
      sql`select notes from document_requirements where id = ${passport.id}`,
    )) as unknown as { notes: string | null }[];
    expect(requirement?.notes).toBeNull();
  });
});

describe('reminders on items', () => {
  it('chase a won item’s overdue document, but not a lost item’s', async () => {
    const deal = await newCase(owner, 'Wren');
    const add = (title: string) =>
      createItem(
        owner,
        createItemSchema.parse({ opportunityId: deal.opportunityId, organizationId, title }),
      );
    const won = await add('Line won');
    const lost = await add('Line lost');
    const checklist = await getOpportunityChecklist(owner, deal.opportunityId);
    const wonDoc = find(checklist, 'Order confirmation', won.id).id;
    const lostDoc = find(checklist, 'Order confirmation', lost.id).id;
    await adminDb().execute(sql`
      update document_requirements set due_date =
        (now() at time zone (select timezone from tenants where id = ${tenantId}))::date - 2
      where id in (${wonDoc}, ${lostDoc})`);
    await adminDb().execute(sql`
      update opportunity_items set status = 'won' where id = ${won.id}`);
    await adminDb().execute(sql`
      update opportunity_items set status = 'lost',
        lost_reason_id = (select id from lost_reasons where tenant_id = ${tenantId} limit 1)
      where id = ${lost.id}`);

    await sweepTenant(tenantId);

    const rows = (await adminDb().execute(sql`
      select dedupe_key from notifications
      where tenant_id = ${tenantId} and type = 'document_overdue'`)) as unknown as {
      dedupe_key: string;
    }[];
    expect(rows.some((row) => row.dedupe_key.includes(wonDoc))).toBe(true);
    expect(rows.some((row) => row.dedupe_key.includes(lostDoc))).toBe(false);
  });
});
