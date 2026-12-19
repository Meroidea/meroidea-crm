import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { anonymizeContact, mergeContacts } from '@/modules/contacts/privacy';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { getOpportunityChecklist } from '@/modules/documents/queries';
import { createDocumentRequest } from '@/modules/documents/request-service';
import { createDocumentRequestSchema, documentTypeFieldsSchema } from '@/modules/documents/schemas';
import { addDocumentType } from '@/modules/documents/service';
import { getInvoice } from '@/modules/invoices/queries';
import { createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity } from '@/modules/opportunities/service';
import {
  decideQuote,
  finishPortalUpload,
  getPortalView,
  startPortalUpload,
} from '@/modules/portal/public';
import { getPortalShare } from '@/modules/portal/queries';
import { createPortalLinkSchema } from '@/modules/portal/schemas';
import { createPortalLink, revokePortalLink } from '@/modules/portal/service';
import { getQuote, listQuotes } from '@/modules/quotes/queries';
import { saveQuoteSchema } from '@/modules/quotes/schemas';
import {
  deleteQuote,
  markQuoteSent,
  raiseInvoiceFromQuote,
  saveQuote,
  withdrawQuote,
} from '@/modules/quotes/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Quotes and the client portal (ADR-116): staff prepare and send quotes within their scope; only
// the customer answers them, through a portal link that reaches one person and nothing else.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const meta = { ip: '203.0.113.9', userAgent: 'test' };
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let mia: TenantContext;
let max: TenantContext;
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

async function newPerson(ctx: TenantContext, firstName: string) {
  const contact = await createContact(
    ctx,
    createContactSchema.parse({ firstName, email: mail(firstName.toLowerCase()) }),
  );
  const opportunity = await createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${firstName} job`, contactId: contact.id }),
  );
  return { contactId: contact.id, opportunityId: opportunity.id };
}

function quoteInput(
  ctx: TenantContext,
  record: { contactId: string; opportunityId?: string | null },
  extra: Record<string, unknown> = {},
) {
  const today = zonedToday(ctx.tenant.timezone);
  return saveQuoteSchema.parse({
    contactId: record.contactId,
    opportunityId: record.opportunityId ?? null,
    title: 'Kitchen fit-out',
    customerName: 'Test Customer',
    customerEmail: mail('customer'),
    issueDate: today,
    validUntil: addDaysToDate(today, 30),
    taxRate: '10',
    lines: [
      { description: 'Labour', quantity: '3', unitPrice: '120.00' },
      { description: 'Materials', quantity: '1', unitPrice: '45.50' },
    ],
    ...extra,
  });
}

async function shareLink(
  ctx: TenantContext,
  record: { contactId: string | null; opportunityId: string | null },
) {
  const shared = await createPortalLink(
    ctx,
    createPortalLinkSchema.parse({ ...record, days: '30', delivery: 'copy' }),
  );
  expect(shared.link).toContain('/portal/');
  return { id: shared.id, token: shared.link!.split('/portal/')[1]! };
}

beforeAll(async () => {
  const a = await createWorkspace(`Quotes Co ${stamp}`, mail('q-owner'));
  tenantId = a.tenantId;
  const miaId = await addMember(tenantId, mail('q-mia'), 'Mia Member', 'member');
  const maxId = await addMember(tenantId, mail('q-max'), 'Max Member', 'member');
  userIds = [a.ownerId, miaId, maxId];
  owner = await contextFor(a.ownerId, tenantId);
  mia = await contextFor(miaId, tenantId);
  max = await contextFor(maxId, tenantId);
  const b = await createWorkspace(`Quotes Elsewhere ${stamp}`, mail('q-other'));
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

describe('quotes', () => {
  it('works out totals on exact decimals and numbers quotes in order', async () => {
    const person = await newPerson(mia, 'Quinn');
    const first = await saveQuote(mia, quoteInput(mia, person));
    const second = await saveQuote(mia, quoteInput(mia, person));
    expect(second.number).toBe(first.number + 1);
    const quote = await getQuote(mia, first.id);
    expect(quote).toMatchObject({
      status: 'draft',
      subtotal: '405.50',
      taxTotal: '40.55',
      total: '446.05',
      ownerUserId: mia.userId,
    });
    expect(quote!.lines.map((line) => line.lineTotal)).toEqual(['360.00', '45.50']);
  });

  it('keeps another staff member’s quotes out of reach of own-scope staff', async () => {
    const person = await newPerson(mia, 'Rory');
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    expect(await getQuote(max, id)).toBeNull();
    expect((await listQuotes(max)).items.map((row) => row.id)).not.toContain(id);
    await expectCode(() => markQuoteSent(max, id), 'NOT_FOUND');
    await expectCode(() => deleteQuote(max, id), 'NOT_FOUND');
    // Nor can a quote be made for a person outside their scope.
    await expectCode(() => saveQuote(max, quoteInput(max, person)), 'NOT_FOUND');
    // The Admin sees everyone's.
    expect(await getQuote(owner, id)).not.toBeNull();
  });

  it('never shows one business’s quotes to another', async () => {
    const person = await newPerson(mia, 'Sasha');
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    expect(await getQuote(other.ctx, id)).toBeNull();
    const rows = await withRls(other.ctx, (tx) =>
      tx.execute(sql`select id from quotes where id = ${id}`),
    );
    expect(rows).toHaveLength(0);
    await expectCode(() => markQuoteSent(other.ctx, id), 'NOT_FOUND');
  });

  it('refuses an opportunity that belongs to someone else', async () => {
    const a = await newPerson(mia, 'Tara');
    const b = await newPerson(mia, 'Uma');
    await expectCode(
      () =>
        saveQuote(mia, quoteInput(mia, { contactId: a.contactId, opportunityId: b.opportunityId })),
      'VALIDATION',
    );
  });

  it('lets no session accept a quote or change one that was sent', async () => {
    const person = await newPerson(mia, 'Vera');
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    await markQuoteSent(mia, id);
    // Sessions cannot write a decision at all, and the guard refuses the status on its own.
    const forged = await rejection(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update quotes set decided_at = now(), decision_name = 'Forged'
          where id = ${id}`),
      ),
    );
    expect(forged).toMatch(/permission denied/);
    const accept = await rejection(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update quotes set status = 'accepted' where id = ${id}`),
      ),
    );
    expect(accept).toMatch(/not allowed/);
    const edit = await rejection(() =>
      withRls(owner, (tx) => tx.execute(sql`update quotes set total = 1 where id = ${id}`)),
    );
    expect(edit).toMatch(/sent quote cannot be changed/);
    await expectCode(() => saveQuote(mia, { ...quoteInput(mia, person), id }), 'CONFLICT');
    await expectCode(() => deleteQuote(mia, id), 'CONFLICT');
    await withdrawQuote(mia, id);
    expect((await getQuote(mia, id))!.status).toBe('withdrawn');
    await deleteQuote(mia, id);
    expect(await getQuote(mia, id)).toBeNull();
  });
});

describe('the client portal', () => {
  it('shows the customer their own record, and lets them accept a quote once', async () => {
    const person = await newPerson(mia, 'Wren');
    const elsewhere = await newPerson(mia, 'Xena');
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    const hidden = await saveQuote(mia, quoteInput(mia, elsewhere));
    const draft = await saveQuote(mia, quoteInput(mia, person, { title: 'Still a draft' }));
    await markQuoteSent(mia, id);
    await markQuoteSent(mia, hidden.id);
    const link = await shareLink(mia, { contactId: person.contactId, opportunityId: null });

    const view = await getPortalView(link.token);
    expect(view).not.toBeNull();
    expect(view!.firstName).toBe('Wren');
    expect(view!.opportunities.map((row) => row.name)).toEqual(['Wren job']);
    expect(view!.quotes.map((row) => row.id)).toEqual([id]);
    expect(view!.quotes[0]).toMatchObject({ state: 'sent', total: '446.05' });
    // Nothing of another person's, no drafts, and nothing internal.
    const text = JSON.stringify(view);
    expect(text).not.toContain(hidden.id);
    expect(text).not.toContain(draft.id);
    expect(text).not.toContain('Xena');
    expect(text).not.toContain(mia.userId);

    // A quote of another person, through this link, does not exist.
    await expectCode(
      () =>
        decideQuote(
          { token: link.token, quoteId: hidden.id, decision: 'accept', name: 'Wren W', note: null },
          meta,
        ),
      'NOT_FOUND',
    );
    const answer = await decideQuote(
      { token: link.token, quoteId: id, decision: 'accept', name: 'Wren Customer', note: null },
      meta,
    );
    expect(answer.status).toBe('accepted');
    await expectCode(
      () =>
        decideQuote(
          {
            token: link.token,
            quoteId: id,
            decision: 'decline',
            name: 'Wren Customer',
            note: null,
          },
          meta,
        ),
      'CONFLICT',
    );

    const quote = await getQuote(mia, id);
    expect(quote).toMatchObject({ status: 'accepted', decisionName: 'Wren Customer' });
    const [audit] = (await adminDb().execute(sql`
      select actor_type, ip, context from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'quote' and entity_id = ${id}
        and actor_type = 'customer_portal'`)) as unknown as {
      actor_type: string;
      ip: string;
      context: Record<string, unknown>;
    }[];
    expect(audit).toMatchObject({ actor_type: 'customer_portal', ip: meta.ip });
    expect(audit!.context).toMatchObject({ portalLinkId: link.id });
    expect(JSON.stringify(audit!.context)).not.toContain('Wren Customer');
    const notices = (await adminDb().execute(sql`
      select type, url from notifications
      where tenant_id = ${tenantId} and user_id = ${mia.userId} and type = 'quote_decided'`)) as unknown as {
      url: string;
    }[];
    expect(notices.map((row) => row.url)).toContain(`/quotes/${id}`);
  });

  it('turns an accepted quote into an invoice once, for those who may invoice', async () => {
    const person = await newPerson(mia, 'Yara');
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    await markQuoteSent(mia, id);
    await expectCode(() => raiseInvoiceFromQuote(owner, id), 'CONFLICT');
    const link = await shareLink(mia, { contactId: person.contactId, opportunityId: null });
    await decideQuote(
      { token: link.token, quoteId: id, decision: 'accept', name: 'Yara Customer', note: null },
      meta,
    );
    // Staff without invoices.manage cannot raise invoices.
    await expectCode(() => raiseInvoiceFromQuote(mia, id), 'FORBIDDEN');
    const { invoiceId } = await raiseInvoiceFromQuote(owner, id);
    const invoice = await getInvoice(owner, invoiceId);
    expect(invoice).toMatchObject({
      status: 'draft',
      total: '446.05',
      customerName: 'Test Customer',
    });
    expect(invoice!.lines).toHaveLength(2);
    expect((await getQuote(owner, id))!.invoiceId).toBe(invoiceId);
    await expectCode(() => raiseInvoiceFromQuote(owner, id), 'CONFLICT');
  });

  it('narrows a link made from an opportunity to that opportunity', async () => {
    const person = await newPerson(mia, 'Zane');
    const second = await createOpportunity(
      mia,
      createOpportunitySchema.parse({ name: 'Zane second job', contactId: person.contactId }),
    );
    const theirs = await saveQuote(mia, quoteInput(mia, person));
    const otherJob = await saveQuote(
      mia,
      quoteInput(mia, { contactId: person.contactId, opportunityId: second.id }),
    );
    const general = await saveQuote(mia, quoteInput(mia, { contactId: person.contactId }));
    for (const quote of [theirs, otherJob, general]) await markQuoteSent(mia, quote.id);
    const link = await shareLink(mia, {
      contactId: person.contactId,
      opportunityId: person.opportunityId,
    });
    const view = await getPortalView(link.token);
    expect(view!.opportunities.map((row) => row.id)).toEqual([person.opportunityId]);
    expect(view!.quotes.map((row) => row.id).sort()).toEqual([theirs.id, general.id].sort());
    await expectCode(
      () =>
        decideQuote(
          {
            token: link.token,
            quoteId: otherJob.id,
            decision: 'accept',
            name: 'Zane Z',
            note: null,
          },
          meta,
        ),
      'NOT_FOUND',
    );
  });

  it('closes when revoked, when the feature is off, and never crosses businesses', async () => {
    const person = await newPerson(mia, 'Abel');
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    await markQuoteSent(mia, id);
    const link = await shareLink(mia, { contactId: person.contactId, opportunityId: null });

    // Another business's link reaches none of this business's quotes.
    const theirPerson = await createContact(
      other.ctx,
      createContactSchema.parse({ firstName: 'Bea', email: mail('bea') }),
    );
    const theirLink = await shareLink(other.ctx, {
      contactId: theirPerson.id,
      opportunityId: null,
    });
    await expectCode(
      () =>
        decideQuote(
          { token: theirLink.token, quoteId: id, decision: 'accept', name: 'Bea B', note: null },
          meta,
        ),
      'NOT_FOUND',
    );
    // Staff of another business cannot see or close the link.
    expect(
      await getPortalShare(other.ctx, { contactId: person.contactId, opportunityId: null }),
    ).toBeNull();
    await expectCode(() => revokePortalLink(other.ctx, link.id), 'NOT_FOUND');
    // Own-scope staff cannot share or close another member's person's portal.
    await expectCode(() => revokePortalLink(max, link.id), 'NOT_FOUND');
    await expectCode(
      () => shareLink(max, { contactId: person.contactId, opportunityId: null }),
      'NOT_FOUND',
    );

    // The link's hash is never readable by a session.
    const hash = await rejection(() =>
      withRls(owner, (tx) => tx.execute(sql`select token_hash from portal_links`)),
    );
    expect(hash).toMatch(/permission denied/);

    await adminDb().execute(sql`
      update tenants set features = array_remove(features, 'client_portal') where id = ${tenantId}`);
    try {
      expect(await getPortalView(link.token)).toBeNull();
    } finally {
      await adminDb().execute(sql`
        update tenants set features = array_append(features, 'client_portal') where id = ${tenantId}`);
    }
    expect(await getPortalView(link.token)).not.toBeNull();

    await revokePortalLink(mia, link.id);
    expect(await getPortalView(link.token)).toBeNull();
    await expectCode(
      () =>
        decideQuote(
          { token: link.token, quoteId: id, decision: 'accept', name: 'Abel A', note: null },
          meta,
        ),
      'NOT_FOUND',
    );
  });

  it('refuses an expired quote and filled-in honeypots', async () => {
    const person = await newPerson(mia, 'Cleo');
    const today = zonedToday(mia.tenant.timezone);
    const { id } = await saveQuote(mia, quoteInput(mia, person));
    await markQuoteSent(mia, id);
    const link = await shareLink(mia, { contactId: person.contactId, opportunityId: null });
    await expectCode(
      () =>
        decideQuote(
          {
            token: link.token,
            quoteId: id,
            decision: 'accept',
            name: 'Cleo C',
            note: null,
            website: 'http://spam.example.com',
          },
          meta,
        ),
      'VALIDATION',
    );
    await adminDb().execute(sql`
      update quotes set issue_date = ${addDaysToDate(today, -10)}::date,
        valid_until = ${addDaysToDate(today, -1)}::date where id = ${id}`);
    const view = await getPortalView(link.token);
    expect(view!.quotes[0]!.state).toBe('expired');
    await expectCode(
      () =>
        decideQuote(
          { token: link.token, quoteId: id, decision: 'accept', name: 'Cleo C', note: null },
          meta,
        ),
      'CONFLICT',
    );
  });

  it('takes files for what the business asked for, recorded as through the portal', async () => {
    await addDocumentType(
      owner,
      documentTypeFieldsSchema.parse({ name: 'Portal ID', level: 'contact', isRequired: true }),
    );
    const person = await newPerson(mia, 'Dina');
    const checklist = await getOpportunityChecklist(mia, person.opportunityId);
    const requirementId = checklist.requirements.find((row) => row.typeName === 'Portal ID')!.id;
    await createDocumentRequest(
      mia,
      createDocumentRequestSchema.parse({
        opportunityId: person.opportunityId,
        contactId: null,
        requirementIds: [requirementId],
        days: 14,
        delivery: 'link',
      }),
    );
    const link = await shareLink(mia, { contactId: person.contactId, opportunityId: null });
    const view = await getPortalView(link.token);
    const item = view!.uploads.find((row) => row.requirementId === requirementId)!;
    expect(item.state).toBe('needed');

    const start = {
      token: link.token,
      requestId: item.requestId,
      requirementId,
      fileName: 'id.pdf',
    };
    const ticket = await startPortalUpload({ ...start, sizeBytes: PDF.length }, meta);
    await writeObject(ticket.path, PDF, 'application/pdf');
    await finishPortalUpload({ ...start, path: ticket.path }, meta);

    const after = await getPortalView(link.token);
    expect(after!.uploads.find((row) => row.requirementId === requirementId)!.state).toBe(
      'received',
    );
    const rows = (await adminDb().execute(sql`
      select actor_type, context from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'document'
        and context->>'portalLinkId' = ${link.id}`)) as unknown as { actor_type: string }[];
    expect(rows.map((row) => row.actor_type)).toEqual(['customer_portal']);

    // Another person's link cannot reach this request.
    const stranger = await newPerson(mia, 'Ezra');
    const strangerLink = await shareLink(mia, {
      contactId: stranger.contactId,
      opportunityId: null,
    });
    await expectCode(
      () => startPortalUpload({ ...start, token: strangerLink.token, sizeBytes: PDF.length }, meta),
      'NOT_FOUND',
    );
  });

  it('moves quotes and links on a merge, and clears them on erasure', async () => {
    const keep = await newPerson(owner, 'Faye');
    const drop = await newPerson(owner, 'Fay');
    const moved = await saveQuote(owner, quoteInput(owner, { contactId: drop.contactId }));
    await mergeContacts(owner, { keepId: keep.contactId, dropId: drop.contactId });
    expect((await getQuote(owner, moved.id))!.contactId).toBe(keep.contactId);

    const erased = await newPerson(owner, 'Gil');
    const { id } = await saveQuote(owner, quoteInput(owner, { contactId: erased.contactId }));
    await markQuoteSent(owner, id);
    const link = await shareLink(owner, { contactId: erased.contactId, opportunityId: null });
    await anonymizeContact(owner, erased.contactId);
    expect(await getPortalView(link.token)).toBeNull();
    const [row] = (await adminDb().execute(sql`
      select status, customer_name, customer_email from quotes where id = ${id}`)) as unknown as {
      status: string;
      customer_name: string;
      customer_email: string | null;
    }[];
    expect(row).toEqual({ status: 'withdrawn', customer_name: 'Erased', customer_email: null });
    const [revoked] = (await adminDb().execute(sql`
      select revoked_at from portal_links where id = ${link.id}`)) as unknown as {
      revoked_at: Date | null;
    }[];
    expect(revoked!.revoked_at).not.toBeNull();
  });
});
