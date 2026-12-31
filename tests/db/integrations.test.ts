import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { GET as readCalendar } from '@/app/api/calendar/[file]/route';
import { feedIncludes } from '@/modules/calendar/feed-includes';
import { calendarFeedFor } from '@/modules/calendar/public';
import { createCalendarFeed, revokeCalendarFeed } from '@/modules/calendar/service';
import { createContactSchema, linkOrganizationSchema } from '@/modules/contacts/schemas';
import { createContact, linkOrganization } from '@/modules/contacts/service';
import { mergeContacts } from '@/modules/contacts/privacy';
import { findContactDuplicatePairs, findOrganizationDuplicatePairs } from '@/modules/dedup/queries';
import { dismissDuplicate } from '@/modules/dedup/service';
import { getInvoice } from '@/modules/invoices/queries';
import { saveInvoiceSchema } from '@/modules/invoices/schemas';
import { markInvoiceSent, saveInvoice } from '@/modules/invoices/service';
import { createOrganizationSchema } from '@/modules/organizations/schemas';
import { createOrganization, mergeOrganizations } from '@/modules/organizations/service';
import { listDailySales } from '@/modules/sales/queries';
import { dailySaleSchema } from '@/modules/sales/schemas';
import { saveDailySale } from '@/modules/sales/service';
import { createTaskSchema } from '@/modules/tasks/schemas';
import { createTask } from '@/modules/tasks/service';
import { receiveInbound } from '@/modules/webhooks/inbound';
import { listWebhookKeys, listWebhookEndpoints } from '@/modules/webhooks/queries';
import { webhookEndpointSchema } from '@/modules/webhooks/schemas';
import {
  createWebhookKey,
  revokeWebhookKey,
  saveWebhookEndpoint,
  sendTestDelivery,
} from '@/modules/webhooks/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let manager: TenantContext;
let member: TenantContext;
let other: { tenantId: string; userIds: string[]; ctx: TenantContext };
let today: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function expectDenied(run: () => Promise<unknown>) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).not.toBeNull();
}

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

const tokenOf = (url: string) => /\/api\/calendar\/([^/]+)\.ics$/.exec(url)?.[1] ?? '';

beforeAll(async () => {
  const a = await createWorkspace('Integrations Alpha', mail('int-owner'));
  const managerId = await addMember(a.tenantId, mail('int-mgr'), 'Mia Manager', 'manager');
  const memberId = await addMember(a.tenantId, mail('int-member'), 'Max Member', 'member');
  tenantId = a.tenantId;
  userIds = [a.ownerId, managerId, memberId];
  owner = await contextFor(a.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  member = await contextFor(memberId, tenantId);
  today = zonedToday(owner.tenant.timezone);

  const b = await createWorkspace('Integrations Beta', mail('int-other'));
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

describe('calendar feeds', () => {
  let ownerToken: string;

  it('shows a person only their own dated tasks', async () => {
    await createTask(
      owner,
      createTaskSchema.parse({ title: 'Owner renewal', dueDate: addDaysToDate(today, 2) }),
    );
    await createTask(
      member,
      createTaskSchema.parse({ title: 'Member follow-up', dueDate: addDaysToDate(today, 1) }),
    );
    ownerToken = tokenOf((await createCalendarFeed(owner)).url);
    const memberToken = tokenOf((await createCalendarFeed(member)).url);

    const ownerFeed = await calendarFeedFor(ownerToken);
    expect(ownerFeed.kind).toBe('ok');
    const ownerBody = ownerFeed.kind === 'ok' ? ownerFeed.body : '';
    expect(ownerBody).toContain('BEGIN:VCALENDAR');
    expect(ownerBody).toContain('Owner renewal');
    expect(ownerBody).not.toContain('Member follow-up');

    const memberFeed = await calendarFeedFor(memberToken);
    const memberBody = memberFeed.kind === 'ok' ? memberFeed.body : '';
    expect(memberBody).toContain('Member follow-up');
    expect(memberBody).not.toContain('Owner renewal');
  });

  it('never lets another person or business read a feed or its hash', async () => {
    const seen = (await withRls(member, (tx) =>
      tx.execute(
        sql`select count(*)::int as n from calendar_feeds where user_id = ${owner.userId}`,
      ),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
    const theirs = (await withRls(other.ctx, (tx) =>
      tx.execute(sql`select count(*)::int as n from calendar_feeds`),
    )) as unknown as { n: number }[];
    expect(theirs[0]?.n).toBe(0);
    await expectDenied(() =>
      withRls(owner, (tx) => tx.execute(sql`select token_hash from calendar_feeds`)),
    );
  });

  it('is not offered on a support visit, whose links would never be answered', async () => {
    expect(feedIncludes(owner)).not.toBeNull();
    const visiting = { ...owner, isSupport: true };
    expect(feedIncludes(visiting)).toBeNull();
    await expectCode(() => createCalendarFeed(visiting), 'FORBIDDEN');
  });

  it('gives a calendar app a calendar file at the address, and notes that it was read', async () => {
    const file = `${tokenOf((await createCalendarFeed(member)).url)}.ics`;
    const response = await readCalendar(new Request(`http://localhost/api/calendar/${file}`), {
      params: Promise.resolve({ file }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(await response.text()).toMatch(/^BEGIN:VCALENDAR\r\n[^]*END:VCALENDAR\r\n$/);
    const [feed] = await rows<{ read: boolean }>(sql`
      select last_fetched_at is not null as read from calendar_feeds
      where user_id = ${member.userId} and revoked_at is null`);
    expect(feed?.read).toBe(true);
  });

  it('answers not found for a revoked, replaced or made-up link', async () => {
    const replaced = ownerToken;
    const fresh = tokenOf((await createCalendarFeed(owner)).url);
    expect((await calendarFeedFor(replaced)).kind).toBe('not_found');
    expect((await calendarFeedFor(fresh)).kind).toBe('ok');
    await revokeCalendarFeed(owner);
    expect((await calendarFeedFor(fresh)).kind).toBe('not_found');
    expect((await calendarFeedFor('x'.repeat(43))).kind).toBe('not_found');
    expect((await calendarFeedFor('../../etc')).kind).toBe('not_found');
  });
});

describe('daily sales', () => {
  let saleId: string;

  it('lets a manager record a day and refuses a staff member', async () => {
    saleId = (
      await saveDailySale(
        manager,
        dailySaleSchema.parse({
          businessDate: today,
          gross: '1100.00',
          tax: '100.00',
          card: '900',
        }),
      )
    ).id;
    expect(
      (await listDailySales(owner, { from: today, to: today })).some((row) => row.id === saleId),
    ).toBe(true);
    await expectCode(
      () => saveDailySale(member, dailySaleSchema.parse({ businessDate: today, gross: '10' })),
      'FORBIDDEN',
    );
  });

  it('keeps another business out of the sales', async () => {
    expect(
      (await listDailySales(other.ctx, { from: today, to: today })).some(
        (row) => row.id === saleId,
      ),
    ).toBe(false);
    const changed = (await withRls(other.ctx, (tx) =>
      tx.execute(sql`update daily_sales set gross = 1 where id = ${saleId} returning id`),
    )) as unknown as unknown[];
    expect(changed).toHaveLength(0);
  });

  it('refuses linking a day to the books without permission to record money', async () => {
    await expectDenied(() =>
      withRls(manager, (tx) =>
        tx.execute(
          sql`update daily_sales set ledger_entry_id = gen_random_uuid() where id = ${saleId}`,
        ),
      ),
    );
  });
});

describe('webhook keys and inbound events', () => {
  let posKey: string;
  let posKeyId: string;

  it('lets only someone with webhooks.manage make keys, and hides them from other businesses', async () => {
    const made = await createWebhookKey(owner, { name: 'Till', kind: 'pos_sales' });
    posKey = made.key;
    posKeyId = made.id;
    expect(posKey).toMatch(/^mwk_[A-Za-z0-9_-]{43}$/);
    await expectCode(
      () => createWebhookKey(manager, { name: 'Mine', kind: 'pos_sales' }),
      'FORBIDDEN',
    );
    expect((await listWebhookKeys(owner)).map((key) => key.id)).toContain(posKeyId);
    expect(await listWebhookKeys(other.ctx)).toEqual([]);
    const [stored] = await rows<{ key_hash: string }>(
      sql`select key_hash from webhook_keys where id = ${posKeyId}`,
    );
    expect(stored?.key_hash).not.toContain(posKey.slice(4));
  });

  it('never lets a session make a key that acts as someone else', async () => {
    await expectDenied(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`insert into webhook_keys (tenant_id, name, kind, key_prefix, key_hash, created_by)
          values (${tenantId}, 'Sneaky', 'pos_sales', 'mwk_xxxxxxxx', ${`h-${stamp}`}, ${manager.userId})`),
      ),
    );
  });

  it('records a day from a point of sale once, and a resend changes nothing', async () => {
    const body = { id: `z-${stamp}`, date: today, gross: 250.5, tax: '22.77', cash: 50 };
    const first = await receiveInbound('pos_sales', `Bearer ${posKey}`, body);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, outcome: 'applied' });
    const again = await receiveInbound('pos_sales', `Bearer ${posKey}`, body);
    expect(again.body).toMatchObject({ ok: true, outcome: 'unchanged' });
    const [counted] = await rows<{ n: number }>(sql`
      select count(*)::int as n from daily_sales
      where tenant_id = ${tenantId} and key_id = ${posKeyId} and external_id = ${`z-${stamp}`}`);
    expect(counted?.n).toBe(1);
    const [audit] = await rows<{ n: number }>(sql`
      select count(*)::int as n from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'daily_sale' and action = 'create'`);
    expect(audit?.n).toBeGreaterThan(0);
  });

  it('refuses a wrong, foreign-kind or bad payload', async () => {
    expect((await receiveInbound('pos_sales', null, {})).status).toBe(401);
    expect((await receiveInbound('pos_sales', 'Bearer mwk_nope', {})).status).toBe(401);
    expect((await receiveInbound('invoice_status', `Bearer ${posKey}`, {})).status).toBe(401);
    expect(
      (await receiveInbound('pos_sales', `Bearer ${posKey}`, { id: 'a', date: 'x', gross: 1 }))
        .status,
    ).toBe(400);
  });

  it('marks an invoice paid from an accounting system, as the key’s person', async () => {
    const { id } = await saveInvoice(
      owner,
      saveInvoiceSchema.parse({
        customerName: 'Lumen Studio',
        issueDate: today,
        dueDate: addDaysToDate(today, 14),
        taxRate: '10',
        lines: [{ description: 'Work', quantity: '1', unitPrice: '100' }],
      }),
    );
    await markInvoiceSent(owner, id);
    const [invoice] = await rows<{ number: number }>(
      sql`select number from invoices where id = ${id}`,
    );
    const { key } = await createWebhookKey(owner, { name: 'Accounts', kind: 'invoice_status' });
    const paid = await receiveInbound('invoice_status', `Bearer ${key}`, {
      id: `pay-${stamp}`,
      invoice: invoice!.number,
      status: 'paid',
      reference: 'BANK-1',
    });
    expect(paid.status).toBe(200);
    expect((await getInvoice(owner, id))?.status).toBe('paid');
    const missing = await receiveInbound('invoice_status', `Bearer ${key}`, {
      id: `miss-${stamp}`,
      invoice: 999999,
      status: 'void',
    });
    expect(missing.status).toBe(404);
  });

  it('stops a revoked key at once', async () => {
    await revokeWebhookKey(owner, posKeyId);
    const after = await receiveInbound('pos_sales', `Bearer ${posKey}`, {
      id: `late-${stamp}`,
      date: today,
      gross: '5',
    });
    expect(after.status).toBe(401);
  });
});

describe('outbound webhooks', () => {
  let endpointId: string;

  it('queues an event when a contact is created, for this business’s endpoints only', async () => {
    const saved = await saveWebhookEndpoint(
      owner,
      webhookEndpointSchema.parse({
        name: 'CRM sync',
        url: 'https://hooks.example.com/meroidea',
        events: ['contact.created'],
      }),
    );
    endpointId = saved.id;
    expect(saved.secret).toMatch(/^mwhsec_/);
    const contact = await createContact(owner, createContactSchema.parse({ firstName: 'Hooked' }));
    const [queued] = await rows<{ n: number }>(sql`
      select count(*)::int as n from webhook_deliveries
      where tenant_id = ${tenantId} and endpoint_id = ${endpointId}
        and event_type = 'contact.created' and subject_id = ${contact.id}`);
    expect(queued?.n).toBe(1);
    await createContact(other.ctx, createContactSchema.parse({ firstName: 'Elsewhere' }));
    const [leaked] = await rows<{ n: number }>(sql`
      select count(*)::int as n from webhook_deliveries d
      join contacts c on c.id = d.subject_id
      where d.endpoint_id = ${endpointId} and c.tenant_id <> ${tenantId}`);
    expect(leaked?.n).toBe(0);
  });

  it('keeps endpoints and deliveries to webhooks.manage in this business', async () => {
    expect(await listWebhookEndpoints(other.ctx)).toEqual([]);
    await expectCode(() => sendTestDelivery(manager, endpointId), 'FORBIDDEN');
    await expectCode(() => sendTestDelivery(other.ctx, endpointId), 'NOT_FOUND');
    const seen = (await withRls(manager, (tx) =>
      tx.execute(sql`select
        (select count(*)::int from webhook_endpoints) as endpoints,
        (select count(*)::int from webhook_deliveries) as deliveries`),
    )) as unknown as { endpoints: number; deliveries: number }[];
    expect(seen[0]).toEqual({ endpoints: 0, deliveries: 0 });
    await expectDenied(() =>
      withRls(owner, (tx) => tx.execute(sql`select secret_ciphertext from webhook_endpoints`)),
    );
  });

  it('refuses endpoints on private or non-https addresses', async () => {
    for (const url of ['https://127.0.0.1/x', 'https://intranet.local/x', 'https://10.0.0.1/x']) {
      await expectCode(
        () =>
          saveWebhookEndpoint(
            owner,
            webhookEndpointSchema.parse({ name: 'Bad', url, events: ['contact.created'] }),
          ),
        'VALIDATION',
      );
    }
  });
});

describe('find and merge duplicates', () => {
  let keepId: string;
  let dropId: string;

  it('finds people with the same email, only within the business', async () => {
    const email = mail('twin');
    keepId = (
      await createContact(
        owner,
        createContactSchema.parse({ firstName: 'Tara', lastName: 'Twin', email }),
      )
    ).id;
    // The form refuses a second person with the same email; older records and imports can
    // still hold one, which is what this tool is for.
    const [dropped] = await rows<{ id: string }>(sql`
      insert into contacts (tenant_id, first_name, last_name, email, email_normalized, owner_user_id, created_by)
      values (${tenantId}, 'T', 'Twin', ${email.toUpperCase()}, ${email}, ${owner.userId}, ${owner.userId})
      returning id`);
    dropId = dropped!.id;
    await createContact(other.ctx, createContactSchema.parse({ firstName: 'Tara', email }));
    const pairs = await findContactDuplicatePairs(owner);
    const pair = pairs.find(
      (candidate) =>
        [candidate.first.id, candidate.second.id].sort().join() === [keepId, dropId].sort().join(),
    );
    expect(pair?.reasons).toContain('email');
    const theirs = await findContactDuplicatePairs(other.ctx);
    expect(theirs.some((p) => [p.first.id, p.second.id].includes(keepId))).toBe(false);
    await expectCode(() => findContactDuplicatePairs(member), 'FORBIDDEN');
  });

  it('stops offering a pair marked not the same', async () => {
    await dismissDuplicate(manager, { kind: 'contact', firstId: dropId, secondId: keepId });
    const pairs = await findContactDuplicatePairs(owner);
    expect(
      pairs.some((p) => [p.first.id, p.second.id].sort().join() === [keepId, dropId].sort().join()),
    ).toBe(false);
  });

  it('moves the duplicate’s tasks to the record kept', async () => {
    const task = await createTask(
      owner,
      createTaskSchema.parse({ title: 'Call the twin', contactId: dropId }),
    );
    await mergeContacts(owner, { keepId, dropId });
    const [moved] = await rows<{ contact_id: string }>(
      sql`select contact_id from tasks where id = ${task.id}`,
    );
    expect(moved?.contact_id).toBe(keepId);
    const [dropped] = await rows<{ deleted: boolean }>(
      sql`select deleted_at is not null as deleted from contacts where id = ${dropId}`,
    );
    expect(dropped?.deleted).toBe(true);
  });

  it('merges organizations, moving their people, and never across businesses', async () => {
    const keep = await createOrganization(
      owner,
      createOrganizationSchema.parse({
        name: 'Harbour Tools',
        website: 'https://harbour.example.com',
      }),
    );
    const drop = await createOrganization(
      owner,
      createOrganizationSchema.parse({
        name: 'Harbour Tools Pty',
        website: 'https://harbour.example.com',
      }),
    );
    const theirs = await createOrganization(
      other.ctx,
      createOrganizationSchema.parse({ name: 'Harbour Tools' }),
    );
    const person = await createContact(owner, createContactSchema.parse({ firstName: 'Ora' }));
    await linkOrganization(
      owner,
      linkOrganizationSchema.parse({
        contactId: person.id,
        organizationId: drop.id,
        relationship: 'Buyer',
      }),
    );
    const pairs = await findOrganizationDuplicatePairs(manager);
    expect(
      pairs.some(
        (p) => [p.first.id, p.second.id].sort().join() === [keep.id, drop.id].sort().join(),
      ),
    ).toBe(true);
    await expectCode(
      () => mergeOrganizations(owner, { keepId: keep.id, dropId: theirs.id }),
      'NOT_FOUND',
    );
    await expectCode(
      () => mergeOrganizations(member, { keepId: keep.id, dropId: drop.id }),
      'FORBIDDEN',
    );
    await mergeOrganizations(manager, { keepId: keep.id, dropId: drop.id });
    const [moved] = await rows<{ organization_id: string }>(
      sql`select organization_id from contact_organizations where contact_id = ${person.id}`,
    );
    expect(moved?.organization_id).toBe(keep.id);
  });
});

describe('mailboxes', () => {
  let accountId: string;
  let messageId: string;

  beforeAll(async () => {
    const [account] = await rows<{ id: string }>(sql`
      insert into social_accounts (tenant_id, platform, external_id, name, username, connected_by)
      values (${tenantId}, 'email', ${mail('desk')}, 'Desk', ${mail('desk')}, ${owner.userId})
      returning id`);
    accountId = account!.id;
    await adminDb().execute(sql`
      insert into email_mailboxes (account_id, tenant_id, imap_host, imap_port, smtp_host, smtp_port, username, created_by)
      values (${accountId}, ${tenantId}, 'imap.example.com', 993, 'smtp.example.com', 465, 'desk', ${owner.userId})`);
    const [conversation] = await rows<{ id: string }>(sql`
      insert into social_conversations (tenant_id, account_id, participant_id, participant_email)
      values (${tenantId}, ${accountId}, ${`email:${stamp}`}, ${mail('customer')}) returning id`);
    const [message] = await rows<{ id: string }>(sql`
      insert into social_messages (tenant_id, conversation_id, account_id, direction, body, sent_at, sent_by_user_id, status)
      values (${tenantId}, ${conversation!.id}, ${accountId}, 'outbound', 'Hello', now(), ${owner.userId}, 'sent')
      returning id`);
    messageId = message!.id;
  });

  it('shows a mailbox to people who can see the inbox, but never its password, and not to other businesses', async () => {
    const mine = (await withRls(manager, (tx) =>
      tx.execute(sql`select imap_host from email_mailboxes where account_id = ${accountId}`),
    )) as unknown as { imap_host: string }[];
    expect(mine[0]?.imap_host).toBe('imap.example.com');
    const theirs = (await withRls(other.ctx, (tx) =>
      tx.execute(sql`select count(*)::int as n from email_mailboxes`),
    )) as unknown as { n: number }[];
    expect(theirs[0]?.n).toBe(0);
    await expectDenied(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`select access_token_ciphertext from social_account_credentials`),
      ),
    );
  });

  it('lets only social.manage change servers, and never the read position', async () => {
    await expectDenied(() =>
      withRls(manager, (tx) =>
        tx.execute(
          sql`update email_mailboxes set imap_host = 'imap.evil.example' where account_id = ${accountId}`,
        ),
      ).then((result) => {
        if ((result as unknown as unknown[]).length === 0) throw new Error('no rows');
      }),
    );
    await expectDenied(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update email_mailboxes set last_uid = 1 where account_id = ${accountId}`),
      ),
    );
  });

  it('records a sent Message-ID once, only on the business’s own outbound mailbox message', async () => {
    await withRls(manager, (tx) =>
      tx.execute(
        sql`select app.social_record_mailbox_message_id(${messageId}::uuid, ${`<a${stamp}@example.com>`})`,
      ),
    );
    await withRls(manager, (tx) =>
      tx.execute(
        sql`select app.social_record_mailbox_message_id(${messageId}::uuid, ${'<b@example.com>'})`,
      ),
    );
    const [row] = await rows<{ email_message_id: string }>(
      sql`select email_message_id from social_messages where id = ${messageId}`,
    );
    expect(row?.email_message_id).toBe(`<a${stamp}@example.com>`);
    await expectDenied(() =>
      withRls(owner, (tx) =>
        tx.execute(
          sql`select app.social_record_mailbox_message_id(${messageId}::uuid, 'not an id')`,
        ),
      ),
    );
    await withRls(other.ctx, (tx) =>
      tx.execute(
        sql`select app.social_record_mailbox_message_id(${messageId}::uuid, '<c@example.com>')`,
      ),
    ).catch(() => undefined);
    const [still] = await rows<{ email_message_id: string }>(
      sql`select email_message_id from social_messages where id = ${messageId}`,
    );
    expect(still?.email_message_id).toBe(`<a${stamp}@example.com>`);
  });
});
