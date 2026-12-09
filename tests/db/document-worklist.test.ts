import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { getOpportunityChecklist } from '@/modules/documents/queries';
import { documentTypeFieldsSchema, worklistFiltersSchema } from '@/modules/documents/schemas';
import {
  addDocumentType,
  finishDocumentUpload,
  startDocumentUpload,
} from '@/modules/documents/service';
import { getWorklist } from '@/modules/documents/worklist-queries';
import { createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity } from '@/modules/opportunities/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Checklists across records (ADR-106): what to collect, verify and renew, within the viewer's
// scope and business only.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let mia: TenantContext;
let max: TenantContext;
let other: { tenantId: string; userIds: string[]; ctx: TenantContext };
let typeIds: { identity: string; agreement: string };

const filters = (input: Record<string, unknown> = {}) => worklistFiltersSchema.parse(input);

async function newCase(ctx: TenantContext, firstName: string, contactId?: string) {
  const contact =
    contactId ?? (await createContact(ctx, createContactSchema.parse({ firstName }))).id;
  const opportunity = await createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${firstName} case`, contactId: contact }),
  );
  const checklist = await getOpportunityChecklist(ctx, opportunity.id);
  const id = (name: string) => checklist.requirements.find((row) => row.typeName === name)!.id;
  return {
    contactId: contact,
    opportunityId: opportunity.id,
    identity: id('Identity document'),
    agreement: id('Signed agreement'),
  };
}

async function setDates(id: string, dates: { expiresIn?: number; dueIn?: number }) {
  const today = sql`(now() at time zone (select timezone from tenants where id = ${tenantId}))::date`;
  await adminDb().execute(sql`
    update document_requirements set
      expires_on = ${dates.expiresIn === undefined ? sql`null` : sql`${today} + ${dates.expiresIn}::int`},
      due_date = ${dates.dueIn === undefined ? sql`null` : sql`${today} + ${dates.dueIn}::int`}
    where id = ${id}`);
}

async function upload(ctx: TenantContext, requirementId: string, via: string) {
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

const ids = async (ctx: TenantContext, input: Record<string, unknown> = {}) =>
  (await getWorklist(ctx, filters(input))).rows.map((row) => row.id);

beforeAll(async () => {
  const a = await createWorkspace(`Worklist Co ${stamp}`, mail('wl-owner'));
  tenantId = a.tenantId;
  const miaId = await addMember(tenantId, mail('wl-mia'), 'Mia Member', 'member');
  const maxId = await addMember(tenantId, mail('wl-max'), 'Max Member', 'member');
  userIds = [a.ownerId, miaId, maxId];
  owner = await contextFor(a.ownerId, tenantId);
  mia = await contextFor(miaId, tenantId);
  max = await contextFor(maxId, tenantId);
  const add = async (fields: Record<string, unknown>) =>
    (await addDocumentType(owner, documentTypeFieldsSchema.parse(fields))).id;
  typeIds = {
    identity: await add({ name: 'Identity document', level: 'contact', isRequired: true }),
    agreement: await add({ name: 'Signed agreement', level: 'opportunity', isRequired: true }),
  };
  const b = await createWorkspace(`Worklist Elsewhere ${stamp}`, mail('wl-other'));
  other = {
    tenantId: b.tenantId,
    userIds: [b.ownerId],
    ctx: await contextFor(b.ownerId, b.tenantId),
  };
  await addDocumentType(
    other.ctx,
    documentTypeFieldsSchema.parse({
      name: 'Identity document',
      level: 'contact',
      isRequired: true,
    }),
  );
}, 60_000);

afterAll(async () => {
  await destroyWorkspace(tenantId, userIds);
  await destroyWorkspace(other.tenantId, other.userIds);
});

describe('checklists across records', () => {
  it('sorts documents into the lists, with counts', async () => {
    const record = await newCase(mia, 'Ana');
    await setDates(record.agreement, { dueIn: -3 });
    await upload(mia, record.identity, record.opportunityId);
    await setDates(record.identity, { expiresIn: 20 });

    const overdue = await getWorklist(mia, filters({ view: 'overdue' }));
    expect(overdue.rows.map((row) => row.id)).toEqual([record.agreement]);
    expect(overdue.rows[0]).toMatchObject({
      typeName: 'Signed agreement',
      contactName: 'Ana',
      opportunityName: 'Ana case',
      ownerName: 'Mia Member',
    });
    expect(await ids(mia, { view: 'chase' })).toEqual([record.agreement]);
    expect(await ids(mia, { view: 'verify' })).toEqual([record.identity]);
    expect(await ids(mia, { view: 'expiring' })).toEqual([record.identity]);
    expect(await ids(mia, { view: 'expired' })).toEqual([]);
    expect(overdue.counts).toEqual({ overdue: 1, chase: 1, verify: 1, expiring: 1, expired: 0 });

    await setDates(record.identity, { expiresIn: -1 });
    expect(await ids(mia, { view: 'expired' })).toEqual([record.identity]);
  });

  it('shows only records within the viewer’s scope', async () => {
    const theirs = await newCase(max, 'Bo');
    const mine = await ids(mia, { view: 'chase' });
    expect(mine).not.toContain(theirs.agreement);
    expect(mine).not.toContain(theirs.identity);
    // The admin sees every record.
    expect(await ids(owner, { view: 'chase' })).toEqual(
      expect.arrayContaining([theirs.agreement, theirs.identity]),
    );
  });

  it('shows a person’s own documents through an opportunity the viewer owns', async () => {
    const theirs = await newCase(max, 'Cy');
    expect(await ids(mia, { view: 'chase' })).not.toContain(theirs.identity);
    // The contact stays Max's; only the opportunity becomes Mia's.
    await adminDb().execute(sql`
      update opportunities set owner_user_id = ${mia.userId} where id = ${theirs.opportunityId}`);
    const visible = await ids(mia, { view: 'chase' });
    expect(visible).toEqual(expect.arrayContaining([theirs.identity, theirs.agreement]));
  });

  it('leaves out closed opportunities, erased people, and other businesses', async () => {
    const closed = await newCase(mia, 'Di');
    await adminDb().execute(sql`
      update opportunities set status = 'won', closed_at = now() where id = ${closed.opportunityId}`);
    const erased = await newCase(mia, 'Ed');
    await adminDb().execute(
      sql`update contacts set anonymized_at = now() where id = ${erased.contactId}`,
    );
    const visible = await ids(owner, { view: 'chase' });
    expect(visible).not.toContain(closed.agreement);
    expect(visible).not.toContain(erased.identity);
    expect(visible).toContain(closed.identity);

    const elsewhere = await createContact(
      other.ctx,
      createContactSchema.parse({ firstName: 'Far' }),
    );
    await createOpportunity(
      other.ctx,
      createOpportunitySchema.parse({ name: 'Far case', contactId: elsewhere.id }),
    );
    const theirs = await getWorklist(other.ctx, filters({ view: 'chase' }));
    expect(theirs.rows.every((row) => row.contactName === 'Far')).toBe(true);
    expect(visible.some((id) => theirs.rows.some((row) => row.id === id))).toBe(false);
  });

  it('filters by document type and pages with a cursor', async () => {
    for (const name of ['Fay', 'Gus', 'Hal']) await newCase(owner, name);
    const onlyIdentity = await getWorklist(
      owner,
      filters({ view: 'chase', typeId: typeIds.identity }),
    );
    expect(onlyIdentity.rows.every((row) => row.typeName === 'Identity document')).toBe(true);

    const all = await ids(owner, { view: 'chase' });
    const first = await getWorklist(owner, filters({ view: 'chase' }), 2);
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await getWorklist(
      owner,
      filters({ view: 'chase', cursor: first.nextCursor }),
      2,
    );
    expect([...first.rows, ...second.rows].map((row) => row.id)).toEqual(all.slice(0, 4));
  });

  it('needs documents.view', async () => {
    await adminDb().execute(sql`
      delete from role_permissions
      where tenant_id = ${tenantId} and permission = 'documents.view'
        and role_id = (select role_id from tenant_memberships
                       where tenant_id = ${tenantId} and user_id = ${max.userId})`);
    const withoutView = await contextFor(max.userId, tenantId);
    const error = await getWorklist(withoutView, filters()).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('FORBIDDEN');
  });
});
