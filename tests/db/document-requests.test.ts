import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { anonymizeContact, mergeContacts } from '@/modules/contacts/privacy';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import {
  finishCustomerUpload,
  getCustomerUploadView,
  startCustomerUpload,
} from '@/modules/documents/public';
import { getContactChecklist, getOpportunityChecklist } from '@/modules/documents/queries';
import { createDocumentRequest, revokeDocumentRequest } from '@/modules/documents/request-service';
import { createDocumentRequestSchema, documentTypeFieldsSchema } from '@/modules/documents/schemas';
import {
  addDocumentType,
  decideRequirement,
  finishDocumentUpload,
  startDocumentUpload,
} from '@/modules/documents/service';
import { createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity } from '@/modules/opportunities/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { readObject, writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Asking a customer for documents through a link (ADR-106 §16): the link only takes files, for
// its own request's checklist items, while the request, business and record are all live.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const meta = { ip: '203.0.113.7', userAgent: 'test' };

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let mia: TenantContext;
let max: TenantContext;
let viewer: TenantContext;
let other: { tenantId: string; userIds: string[]; ctx: TenantContext };

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await Promise.resolve()
    .then(run)
    .then(
      () => null,
      (caught: unknown) => caught,
    );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function rejection(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const wrapped = error as { message?: string; cause?: { message?: string } };
    return `${wrapped.message ?? ''} ${wrapped.cause?.message ?? ''}`;
  }
  throw new Error('expected the query to be rejected');
}

async function newCase(ctx: TenantContext, firstName: string, email?: string) {
  const contact = await createContact(
    ctx,
    createContactSchema.parse({ firstName, ...(email ? { email } : {}) }),
  );
  const opportunity = await createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${firstName} case`, contactId: contact.id }),
  );
  const checklist = await getOpportunityChecklist(ctx, opportunity.id);
  const id = (name: string) => checklist.requirements.find((row) => row.typeName === name)!.id;
  return {
    contactId: contact.id,
    opportunityId: opportunity.id,
    identity: id('Identity document'),
    agreement: id('Signed agreement'),
    address: id('Proof of address'),
  };
}

const send = (
  ctx: TenantContext,
  record: { opportunityId?: string; contactId?: string },
  requirementIds: string[],
  extra: Record<string, unknown> = {},
) =>
  createDocumentRequest(
    ctx,
    createDocumentRequestSchema.parse({
      opportunityId: record.opportunityId ?? null,
      contactId: record.opportunityId ? null : (record.contactId ?? null),
      requirementIds,
      days: 14,
      delivery: 'link',
      ...extra,
    }),
  );

const tokenOf = (link: string | null) => link!.split('/upload/')[1]!;

/** The customer's real two-step flow: ticket, bytes into storage, then finish. */
async function customerUpload(
  token: string,
  requirementId: string,
  bytes: Buffer = PDF,
  fileName = 'scan.pdf',
) {
  const ticket = await startCustomerUpload(
    { token, requirementId, fileName, sizeBytes: bytes.length },
    meta,
  );
  await writeObject(ticket.path, bytes, 'application/pdf');
  await finishCustomerUpload({ token, requirementId, fileName, path: ticket.path }, meta);
  return ticket.path;
}

beforeAll(async () => {
  const a = await createWorkspace(`Requests Co ${stamp}`, mail('rq-owner'));
  tenantId = a.tenantId;
  const miaId = await addMember(tenantId, mail('rq-mia'), 'Mia Member', 'member');
  const maxId = await addMember(tenantId, mail('rq-max'), 'Max Member', 'member');
  const viewerId = await addMember(tenantId, mail('rq-viewer'), 'Vic Viewer', 'member');
  userIds = [a.ownerId, miaId, maxId, viewerId];
  await adminDb().execute(sql`
    with role as (
      insert into roles (tenant_id, key, name) values (${tenantId}, 'doc_viewer', 'Viewer')
      returning id
    )
    insert into role_permissions (tenant_id, role_id, permission, scope)
    select ${tenantId}, role.id, p.permission, p.scope::permission_scope
    from role, (values ('contacts.view', 'all'), ('opportunities.view', 'all'),
                       ('documents.view', 'all')) as p(permission, scope)`);
  await adminDb().execute(sql`
    update tenant_memberships set role_id = (
      select id from roles where tenant_id = ${tenantId} and key = 'doc_viewer'
    ) where tenant_id = ${tenantId} and user_id = ${viewerId}`);
  owner = await contextFor(a.ownerId, tenantId);
  mia = await contextFor(miaId, tenantId);
  max = await contextFor(maxId, tenantId);
  viewer = await contextFor(viewerId, tenantId);
  const add = (fields: Record<string, unknown>) =>
    addDocumentType(owner, documentTypeFieldsSchema.parse(fields));
  await add({ name: 'Identity document', level: 'contact', isRequired: true });
  await add({ name: 'Proof of address', level: 'contact', isRequired: true });
  await add({ name: 'Signed agreement', level: 'opportunity', isRequired: true });
  const b = await createWorkspace(`Requests Elsewhere ${stamp}`, mail('rq-other'));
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

describe('asking the customer for documents', () => {
  it('lets the customer upload what was asked for, and nothing about the record leaks', async () => {
    const record = await newCase(mia, 'Ana');
    const sent = await send(mia, record, [record.identity, record.agreement], {
      message: 'A clear photo is fine.',
    });
    // Email is not set up in tests, so the link is shown to the sender instead.
    expect(sent.emailed).toBe(false);
    const token = tokenOf(sent.link);

    const view = await getCustomerUploadView(token);
    expect(view).toMatchObject({
      businessName: `Requests Co ${stamp}`,
      message: 'A clear photo is fine.',
    });
    expect(view!.items.map((item) => [item.name, item.state])).toEqual([
      ['Identity document', 'needed'],
      ['Signed agreement', 'needed'],
    ]);
    // Only what the page needs: no names, notes, files or other checklist items.
    expect(JSON.stringify(view)).not.toContain('Ana');
    expect(JSON.stringify(view)).not.toContain('Proof of address');

    const path = await customerUpload(token, record.identity, PDF, 'passport.pdf');
    const after = await getCustomerUploadView(token);
    expect(after!.items[0]!.state).toBe('received');
    expect(JSON.stringify(after)).not.toContain('passport.pdf');

    const checklist = await getOpportunityChecklist(mia, record.opportunityId);
    const identity = checklist.requirements.find((row) => row.id === record.identity)!;
    expect(identity.status).toBe('received');
    expect(identity.files).toHaveLength(1);
    expect(identity.files[0]).toMatchObject({
      fileName: 'passport.pdf',
      byCustomer: true,
      uploadedByName: null,
    });
    expect(checklist.requests).toHaveLength(1);
    expect(checklist.requests[0]).toMatchObject({
      live: true,
      emailed: false,
      createdByName: 'Mia Member',
    });
    expect(checklist.requests[0]!.documents).toEqual([
      { typeName: 'Identity document', arrived: true },
      { typeName: 'Signed agreement', arrived: false },
    ]);

    const [row] = (await adminDb().execute(sql`
      select d.uploaded_by, d.document_request_id is not null as via_link,
        (select actor_type from audit_logs where entity_id = d.id and action = 'create') as actor,
        (select count(*)::int from notifications n
          where n.user_id = ${mia.userId} and n.type = 'document_uploaded') as notices
      from documents d where d.storage_path = ${path}`)) as unknown as {
      uploaded_by: string | null;
      via_link: boolean;
      actor: string;
      notices: number;
    }[];
    expect(row).toEqual({ uploaded_by: null, via_link: true, actor: 'customer_link', notices: 1 });
  });

  it('refuses items outside the request, a wrong path, a bad file, an accepted item and a filled honeypot', async () => {
    const record = await newCase(mia, 'Ben');
    const token = tokenOf((await send(mia, record, [record.identity])).link);
    const elsewhere = await newCase(owner, 'Elsewhere');

    // Another of the same person's items, and another record's, are not part of the request.
    await expectCode(
      () =>
        startCustomerUpload(
          { token, requirementId: record.address, fileName: 'a.pdf', sizeBytes: 10 },
          meta,
        ),
      'NOT_FOUND',
    );
    await expectCode(
      () =>
        startCustomerUpload(
          { token, requirementId: elsewhere.identity, fileName: 'a.pdf', sizeBytes: 10 },
          meta,
        ),
      'NOT_FOUND',
    );
    await expectCode(
      () =>
        startCustomerUpload(
          { token, requirementId: record.identity, fileName: 'a.pdf', sizeBytes: 10, website: 'x' },
          meta,
        ),
      'VALIDATION',
    );
    // A path the server did not issue for this person, even one in the same business.
    const foreign = `${tenantId}/contacts/${elsewhere.contactId}/${crypto.randomUUID()}.pdf`;
    await writeObject(foreign, PDF, 'application/pdf');
    await expectCode(
      () =>
        finishCustomerUpload(
          { token, requirementId: record.identity, fileName: 'a.pdf', path: foreign },
          meta,
        ),
      'VALIDATION',
    );
    // Not the file it claims to be: refused and deleted.
    const ticket = await startCustomerUpload(
      { token, requirementId: record.identity, fileName: 'photo.png', sizeBytes: PDF.length },
      meta,
    );
    await writeObject(ticket.path, PDF, 'image/png');
    await expectCode(
      () =>
        finishCustomerUpload(
          { token, requirementId: record.identity, fileName: 'photo.png', path: ticket.path },
          meta,
        ),
      'VALIDATION',
    );
    expect(await readObject(ticket.path)).toBeNull();

    await customerUpload(token, record.identity);
    await decideRequirement(owner, {
      id: record.identity,
      status: 'verified',
      reason: null,
      viaOpportunityId: record.opportunityId,
    });
    expect((await getCustomerUploadView(token))!.items[0]!.state).toBe('accepted');
    await expectCode(
      () =>
        startCustomerUpload(
          { token, requirementId: record.identity, fileName: 'a.pdf', sizeBytes: 10 },
          meta,
        ),
      'VALIDATION',
    );
  });

  it('never deletes a saved file when its finish step is sent again', async () => {
    const record = await newCase(mia, 'Lea');
    // The customer's flow.
    const token = tokenOf((await send(mia, record, [record.identity])).link);
    const path = await customerUpload(token, record.identity);
    await expectCode(
      () =>
        finishCustomerUpload(
          { token, requirementId: record.identity, fileName: 'scan.pdf', path },
          meta,
        ),
      'CONFLICT',
    );
    expect(await readObject(path)).not.toBeNull();
    // Staff's flow, by someone who may upload but not remove files.
    const base = {
      requirementId: record.agreement,
      contactId: null,
      opportunityId: null,
      viaOpportunityId: null,
      fileName: 'agreement.pdf',
    };
    const ticket = await startDocumentUpload(mia, { ...base, sizeBytes: PDF.length });
    await writeObject(ticket.path, PDF, 'application/pdf');
    await finishDocumentUpload(mia, { ...base, path: ticket.path });
    await expectCode(() => finishDocumentUpload(mia, { ...base, path: ticket.path }), 'CONFLICT');
    expect(await readObject(ticket.path)).not.toBeNull();
    const checklist = await getOpportunityChecklist(mia, record.opportunityId);
    expect(checklist.requirements.find((row) => row.id === record.agreement)!.files).toHaveLength(
      1,
    );
  });

  it('closes the link when withdrawn, expired, the opportunity closes, the CRM is off, or the person is erased', async () => {
    const withdrawn = await newCase(mia, 'Cara');
    const sent = await send(mia, withdrawn, [withdrawn.identity]);
    await revokeDocumentRequest(mia, { id: sent.id, viaOpportunityId: null });
    expect(await getCustomerUploadView(tokenOf(sent.link))).toBeNull();
    await expectCode(
      () =>
        startCustomerUpload(
          {
            token: tokenOf(sent.link),
            requirementId: withdrawn.identity,
            fileName: 'a.pdf',
            sizeBytes: 10,
          },
          meta,
        ),
      'NOT_FOUND',
    );

    const expired = await newCase(mia, 'Dev');
    const late = await send(mia, expired, [expired.identity]);
    await adminDb().execute(
      sql`update document_requests set expires_at = now() - interval '1 minute' where id = ${late.id}`,
    );
    expect(await getCustomerUploadView(tokenOf(late.link))).toBeNull();

    const closed = await newCase(mia, 'Eli');
    const won = await send(mia, closed, [closed.identity]);
    await adminDb().execute(
      sql`update opportunities set status = 'won', closed_at = now() where id = ${closed.opportunityId}`,
    );
    expect(await getCustomerUploadView(tokenOf(won.link))).toBeNull();

    const switched = await newCase(mia, 'Fay');
    const off = await send(mia, switched, [switched.identity]);
    await adminDb().execute(
      sql`update tenants set features = array_remove(features, 'checklists') where id = ${tenantId}`,
    );
    try {
      expect(await getCustomerUploadView(tokenOf(off.link))).toBeNull();
    } finally {
      await adminDb().execute(
        sql`update tenants set features = array_append(features, 'checklists') where id = ${tenantId}`,
      );
    }
    expect(await getCustomerUploadView(tokenOf(off.link))).not.toBeNull();

    const erased = await newCase(owner, 'Gus');
    const gone = await send(owner, erased, [erased.identity], { message: 'Hi Gus' });
    await anonymizeContact(owner, erased.contactId);
    expect(await getCustomerUploadView(tokenOf(gone.link))).toBeNull();
    const [left] = (await adminDb().execute(
      sql`select message, revoked_at is not null as revoked from document_requests where id = ${gone.id}`,
    )) as unknown as { message: string | null; revoked: boolean }[];
    expect(left).toEqual({ message: null, revoked: true });
  });

  it('only sends for open items on a record the sender can see and change', async () => {
    const record = await newCase(mia, 'Hal');
    const theirs = await newCase(max, 'Ivy');
    // Another member's record, and another business's: not found.
    await expectCode(() => send(max, record, [record.identity]), 'NOT_FOUND');
    await expectCode(() => send(other.ctx, record, [record.identity]), 'NOT_FOUND');
    // Documents.view alone does not send.
    await expectCode(() => send(viewer, record, [record.identity]), 'FORBIDDEN');
    // Someone else's item, from this record.
    await expectCode(() => send(mia, record, [theirs.identity]), 'VALIDATION');
    // A person's own documents can be asked for from their page, but not an opportunity's.
    await expectCode(
      () => send(mia, { contactId: record.contactId }, [record.agreement]),
      'VALIDATION',
    );
    expect((await send(mia, { contactId: record.contactId }, [record.identity])).link).toContain(
      '/upload/',
    );
    // Email needs an address on file.
    await expectCode(
      () => send(mia, record, [record.identity], { delivery: 'email' }),
      'VALIDATION',
    );
    // Once received, it is no longer asked for.
    const token = tokenOf((await send(mia, record, [record.address])).link);
    await customerUpload(token, record.address);
    await expectCode(() => send(mia, record, [record.address]), 'VALIDATION');
    // Withdrawing follows the same scope.
    const sent = await send(mia, record, [record.identity]);
    await expectCode(
      () => revokeDocumentRequest(max, { id: sent.id, viaOpportunityId: null }),
      'NOT_FOUND',
    );
    await expectCode(
      () => revokeDocumentRequest(other.ctx, { id: sent.id, viaOpportunityId: null }),
      'NOT_FOUND',
    );
  });

  it('keeps the link secret from sessions and its files out of their reach to fake', async () => {
    const record = await newCase(owner, 'Jo');
    const sent = await send(owner, record, [record.identity]);
    expect(
      await rejection(() =>
        withRls(owner, (tx) =>
          tx.execute(sql`select token_hash from document_requests where id = ${sent.id}`),
        ),
      ),
    ).toMatch(/permission denied/);
    // A session cannot write a file as if a customer had sent it.
    expect(
      await rejection(() =>
        withRls(owner, (tx) =>
          tx.execute(sql`
            insert into documents (tenant_id, contact_id, requirement_id, document_type_id,
              file_name, storage_path, mime_type, size_bytes, uploaded_by, document_request_id)
            select tenant_id, contact_id, id, document_type_id, 'x.pdf',
              ${`${tenantId}/contacts/${record.contactId}/${crypto.randomUUID()}.pdf`},
              'application/pdf', 1, ${owner.userId}, ${sent.id}
            from document_requirements where id = ${record.identity}`),
        ),
      ),
    ).toMatch(/row-level security/);
    // Other businesses do not see the request at all.
    const seen = (await withRls(other.ctx, (tx) =>
      tx.execute(sql`select id from document_requests where id = ${sent.id}`),
    )) as unknown as unknown[];
    expect(seen).toHaveLength(0);
  });

  it('keeps a link working when its person is merged into another record', async () => {
    const keep = await newCase(owner, 'Kim');
    const drop = await newCase(owner, 'Kim duplicate');
    const token = tokenOf((await send(owner, { contactId: drop.contactId }, [drop.identity])).link);
    await mergeContacts(owner, { keepId: keep.contactId, dropId: drop.contactId });
    const view = await getCustomerUploadView(token);
    expect(view!.items.map((item) => item.name)).toEqual(['Identity document']);
    await customerUpload(token, view!.items[0]!.requirementId);
    const merged = await getContactChecklist(owner, keep.contactId);
    const identity = merged.requirements.find((row) => row.typeName === 'Identity document')!;
    expect(identity.status).toBe('received');
    expect(identity.files.some((file) => file.byCustomer)).toBe(true);
  });
  it('shows the link when the email cannot be sent, and the request still works', async () => {
    const record = await newCase(mia, 'Nia', mail('rq-nia'));
    // Email is not set up in tests, which is the same answer as a failed send.
    const sent = await send(mia, record, [record.identity], { delivery: 'email' });
    expect(sent).toMatchObject({ emailed: false, emailFailed: true });
    const view = await getCustomerUploadView(tokenOf(sent.link));
    expect(view!.items.map((item) => item.name)).toEqual(['Identity document']);
    const [row] = (await adminDb().execute(
      sql`select emailed from document_requests where id = ${sent.id}`,
    )) as unknown as { emailed: boolean }[];
    expect(row).toEqual({ emailed: false });
    // A link asked for directly is not a failure.
    expect((await send(mia, record, [record.agreement])).emailFailed).toBe(false);
  });

  it('lets only the sender mark their own request as emailed', async () => {
    const record = await newCase(mia, 'Oli');
    const sent = await send(mia, record, [record.identity]);
    const mark = (ctx: TenantContext) =>
      withRls(ctx, (tx) =>
        tx.execute(sql`select app.mark_document_request_emailed(${sent.id}::uuid)`),
      );
    const emailed = async () =>
      (
        (await adminDb().execute(
          sql`select emailed from document_requests where id = ${sent.id}`,
        )) as unknown as { emailed: boolean }[]
      )[0]!.emailed;

    // Another member, and another business: nothing changes.
    await mark(max);
    await mark(other.ctx);
    expect(await emailed()).toBe(false);
    // Someone who may not send links at all is refused.
    expect(await rejection(() => mark(viewer))).toMatch(/not allowed/);
    // A withdrawn request stays as it was.
    const withdrawn = await send(mia, record, [record.agreement]);
    await revokeDocumentRequest(mia, { id: withdrawn.id, viaOpportunityId: null });
    await withRls(mia, (tx) =>
      tx.execute(sql`select app.mark_document_request_emailed(${withdrawn.id}::uuid)`),
    );
    const [closed] = (await adminDb().execute(
      sql`select emailed from document_requests where id = ${withdrawn.id}`,
    )) as unknown as { emailed: boolean }[];
    expect(closed!.emailed).toBe(false);

    await mark(mia);
    expect(await emailed()).toBe(true);
  });

  it('never lets a session add another person’s document, or add to someone else’s request', async () => {
    const record = await newCase(mia, 'Pia');
    const stranger = await newCase(mia, 'Quinn');
    const sent = await send(mia, record, [record.identity]);
    const addItem = (ctx: TenantContext, requirementId: string) =>
      rejection(() =>
        withRls(ctx, (tx) =>
          tx.execute(sql`
            insert into document_request_items (tenant_id, request_id, requirement_id)
            values (${tenantId}, ${sent.id}, ${requirementId})`),
        ),
      );
    // Another person's document, into the sender's own request.
    expect(await addItem(mia, stranger.identity)).toMatch(/row-level security/);
    // The right person's document, but someone else's request.
    expect(await addItem(owner, record.address)).toMatch(/row-level security/);
    const view = await getCustomerUploadView(tokenOf(sent.link));
    expect(view!.items.map((item) => item.name)).toEqual(['Identity document']);
  });

  it('neither counts nor lists a document that was waived after it was asked for', async () => {
    const record = await newCase(owner, 'Rae');
    await send(owner, record, [record.identity, record.agreement]);
    await decideRequirement(owner, {
      id: record.agreement,
      status: 'waived',
      reason: null,
      viaOpportunityId: record.opportunityId,
    });
    const checklist = await getOpportunityChecklist(owner, record.opportunityId);
    expect(checklist.requests[0]!.documents).toEqual([
      { typeName: 'Identity document', arrived: false },
    ]);
  });
});
