import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { getOpportunityChecklist } from '@/modules/documents/queries';
import { documentTypeFieldsSchema } from '@/modules/documents/schemas';
import {
  addDocumentType,
  decideRequirement,
  finishDocumentUpload,
  startDocumentUpload,
} from '@/modules/documents/service';
import { sweepTenant } from '@/modules/notifications/alerts';
import { NOTIFICATION_EMAIL } from '@/modules/notifications/service';
import { createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity } from '@/modules/opportunities/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Document reminders (ADR-106, docs/database.md §12): a document about to expire, one that has
// expired, and one past its due date are each flagged once, to the record's owner, or to the
// people who verify documents when nobody owns the record.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let otherTenantId: string;
let userIds: string[];
let otherUserIds: string[];
let owner: TenantContext;
let mia: TenantContext;

type Notice = { user_id: string; type: string; title: string; url: string; dedupe_key: string };

async function notices(type: string): Promise<Notice[]> {
  return (await adminDb().execute(sql`
    select user_id, type, title, url, dedupe_key from notifications
    where tenant_id = ${tenantId} and type = ${type}`)) as unknown as Notice[];
}

/** Sets a requirement's dates relative to today in the business's own time zone. */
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

/** A person with a case: their identity document and the case's agreement on the checklist. */
async function newCase(ctx: TenantContext, firstName: string) {
  const contact = await createContact(ctx, createContactSchema.parse({ firstName }));
  const opportunity = await createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${firstName} case`, contactId: contact.id }),
  );
  const checklist = await getOpportunityChecklist(ctx, opportunity.id);
  const pick = (name: string) => {
    const found = checklist.requirements.find((requirement) => requirement.typeName === name);
    if (!found) throw new Error(`no ${name}`);
    return found.id;
  };
  return {
    contactId: contact.id,
    opportunityId: opportunity.id,
    identity: pick('Identity document'),
    agreement: pick('Signed agreement'),
  };
}

beforeAll(async () => {
  const a = await createWorkspace(`Reminders Co ${stamp}`, mail('rem-owner'));
  tenantId = a.tenantId;
  const miaId = await addMember(tenantId, mail('rem-mia'), 'Mia Member', 'member');
  userIds = [a.ownerId, miaId];
  owner = await contextFor(a.ownerId, tenantId);
  mia = await contextFor(miaId, tenantId);
  const add = (fields: Record<string, unknown>) =>
    addDocumentType(owner, documentTypeFieldsSchema.parse(fields));
  await add({ name: 'Identity document', level: 'contact', isRequired: true });
  await add({ name: 'Signed agreement', level: 'opportunity', isRequired: true });

  const b = await createWorkspace(`Elsewhere Co ${stamp}`, mail('rem-other'));
  otherTenantId = b.tenantId;
  otherUserIds = [b.ownerId];
}, 60_000);

afterAll(async () => {
  await destroyWorkspace(tenantId, userIds);
  await destroyWorkspace(otherTenantId, otherUserIds);
});

describe('document reminders', () => {
  it('tells the owner once when a document is 60 days from expiring', async () => {
    const record = await newCase(mia, 'Ana');
    await upload(mia, record.identity, record.opportunityId);
    await setDates(record.identity, { expiresIn: 30 });

    await sweepTenant(tenantId);
    await sweepTenant(tenantId);

    const rows = (await notices('document_expiring')).filter((row) =>
      row.dedupe_key.includes(record.identity),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(mia.userId);
    expect(rows[0]!.title).toMatch(/^Identity document expires on .+: Ana$/);
    expect(rows[0]!.url).toBe(`/contacts/${record.contactId}`);
    // The email names neither the person nor the document.
    expect(NOTIFICATION_EMAIL.document_expiring).not.toMatch(/Ana|Identity/);
  });

  it('does not warn about expiries further than 60 days away', async () => {
    const record = await newCase(mia, 'Bo');
    await upload(mia, record.identity, record.opportunityId);
    await setDates(record.identity, { expiresIn: 61 });
    await sweepTenant(tenantId);
    const rows = (await notices('document_expiring')).filter((row) =>
      row.dedupe_key.includes(record.identity),
    );
    expect(rows).toHaveLength(0);
  });

  it('tells the owner when a document has expired, but not about old expiries', async () => {
    const recent = await newCase(mia, 'Cy');
    await upload(mia, recent.identity, recent.opportunityId);
    await setDates(recent.identity, { expiresIn: -5 });
    const old = await newCase(mia, 'Di');
    await upload(mia, old.identity, old.opportunityId);
    await setDates(old.identity, { expiresIn: -90 });

    await sweepTenant(tenantId);

    const rows = await notices('document_expired');
    expect(rows.filter((row) => row.dedupe_key.includes(recent.identity))).toHaveLength(1);
    expect(rows.filter((row) => row.dedupe_key.includes(old.identity))).toHaveLength(0);
  });

  it('reminds again when a new document brings a new expiry date', async () => {
    const record = await newCase(mia, 'Ed');
    await upload(mia, record.identity, record.opportunityId);
    await setDates(record.identity, { expiresIn: 10 });
    await sweepTenant(tenantId);
    await setDates(record.identity, { expiresIn: 50 });
    await sweepTenant(tenantId);
    const rows = (await notices('document_expiring')).filter((row) =>
      row.dedupe_key.includes(record.identity),
    );
    expect(rows).toHaveLength(2);
  });

  it('flags a document past its due date on the opportunity, to its owner', async () => {
    const record = await newCase(mia, 'Fay');
    await setDates(record.agreement, { dueIn: -2 });
    await sweepTenant(tenantId);
    const rows = (await notices('document_overdue')).filter((row) =>
      row.dedupe_key.includes(record.agreement),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.user_id).toBe(mia.userId);
    expect(rows[0]!.url).toBe(`/opportunities/${record.opportunityId}`);
    expect(rows[0]!.title).toMatch(/^Signed agreement was due on .+: Fay$/);
  });

  it('says nothing about waived documents, documents already in, or closed opportunities', async () => {
    const waived = await newCase(owner, 'Gus');
    await setDates(waived.identity, { expiresIn: 5 });
    await decideRequirement(owner, {
      id: waived.identity,
      status: 'waived',
      reason: null,
      viaOpportunityId: waived.opportunityId,
    });
    // A document already received is not overdue, whatever its due date says.
    const received = await newCase(owner, 'Hal');
    await upload(owner, received.agreement, received.opportunityId);
    await setDates(received.agreement, { dueIn: -1 });
    // A won opportunity's documents are no longer chased.
    const closed = await newCase(owner, 'Ivy');
    await setDates(closed.agreement, { dueIn: -1 });
    await adminDb().execute(
      sql`update opportunities set status = 'won', closed_at = now() where id = ${closed.opportunityId}`,
    );

    await sweepTenant(tenantId);

    const all = [
      ...(await notices('document_expiring')),
      ...(await notices('document_expired')),
      ...(await notices('document_overdue')),
    ];
    for (const id of [waived.identity, received.agreement, closed.agreement]) {
      expect(all.filter((row) => row.dedupe_key.includes(id))).toHaveLength(0);
    }
  });

  it('tells the people who verify documents when nobody owns the record', async () => {
    const record = await newCase(mia, 'Jo');
    await upload(mia, record.identity, record.opportunityId);
    await setDates(record.identity, { expiresIn: 20 });
    await adminDb().execute(
      sql`update contacts set owner_user_id = null where id = ${record.contactId}`,
    );
    await sweepTenant(tenantId);
    const rows = (await notices('document_expiring')).filter((row) =>
      row.dedupe_key.includes(record.identity),
    );
    // The admin verifies across the business; Mia neither owns it now nor verifies.
    expect(rows.map((row) => row.user_id)).toEqual([owner.userId]);
  });

  it('tells nobody in another business, and nothing while the CRM is switched off', async () => {
    const elsewhere = (await adminDb().execute(
      sql`select count(*)::int as total from notifications where tenant_id = ${otherTenantId}`,
    )) as unknown as { total: number }[];
    expect(elsewhere[0]!.total).toBe(0);

    const record = await newCase(mia, 'Kai');
    await upload(mia, record.identity, record.opportunityId);
    await setDates(record.identity, { expiresIn: 15 });
    await adminDb().execute(
      sql`update tenants set features = array_remove(features, 'checklists') where id = ${tenantId}`,
    );
    try {
      const added = (await adminDb().execute(
        sql`select app.sweep_document_alerts(${tenantId}::uuid) as added`,
      )) as unknown as { added: number }[];
      expect(added[0]!.added).toBe(0);
    } finally {
      await adminDb().execute(
        sql`update tenants set features = array_append(features, 'checklists') where id = ${tenantId}`,
      );
    }
  });

  it('cannot be run by a signed-in person', async () => {
    const outcome = (await adminDb().execute(sql`
      select has_function_privilege('authenticated', 'app.sweep_document_alerts(uuid)', 'execute')
        as allowed`)) as unknown as { allowed: boolean }[];
    expect(outcome[0]!.allowed).toBe(false);
  });
});
