import { createHmac } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { POST as metaWebhook } from '@/app/api/webhooks/meta/route';
import { sealCredentials } from '@/modules/social/credentials';
import { markConversationRead } from '@/modules/social/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// "A customer sent a new message" notices (ADR-107). Meta is simulated only as a signed webhook;
// the route, ingest, notifications and row-level security are the real ones.

vi.hoisted(() => {
  process.env.META_APP_ID = 'meta-app-1';
  process.env.META_APP_SECRET = 'meta-secret-0123456789abcdef';
});

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PAGE = `notice-page-${stamp}`;
const OTHER_PAGE = `notice-other-page-${stamp}`;

let tenantId: string;
let otherTenant: string;
const users: string[] = [];
const otherUsers: string[] = [];
let ownerId: string;
let managerId: string;
let staffId: string;
let supportId: string;
let otherOwnerId: string;
let manager: TenantContext;
let owner: TenantContext;

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

beforeAll(async () => {
  // Nothing here should reach Meta; anything that tries gets an error, never the network.
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return url.startsWith('https://graph.facebook.com/')
      ? new Response('{}', { status: 400 })
      : realFetch(input, init);
  });

  const one = await createWorkspace(`Notice Co ${stamp}`, mail('notice-owner'));
  tenantId = one.tenantId;
  ownerId = one.ownerId;
  const two = await createWorkspace(`Notice Other ${stamp}`, mail('notice-other'));
  otherTenant = two.tenantId;
  otherOwnerId = two.ownerId;
  managerId = await addMember(tenantId, mail('notice-manager'), 'Morgan Manager', 'manager');
  staffId = await addMember(tenantId, mail('notice-staff'), 'Sky Staff', 'member');
  supportId = await addMember(tenantId, mail('notice-support'), 'Sam Support', 'manager');
  await adminDb().execute(sql`
    update tenant_memberships set is_support = true
    where tenant_id = ${tenantId} and user_id = ${supportId}`);
  users.push(ownerId, managerId, staffId, supportId);
  otherUsers.push(otherOwnerId);
  owner = await contextFor(ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);

  // Connected Pages with sealed tokens, as a real connection leaves them.
  for (const [tenant, page] of [
    [tenantId, PAGE],
    [otherTenant, OTHER_PAGE],
  ] as const) {
    const [created] = await rows<{ id: string }>(sql`
      insert into social_accounts (tenant_id, platform, external_id, name)
      values (${tenant}, 'facebook', ${page}, 'Notice business') returning id`);
    const sealed = sealCredentials(tenant, created!.id, {
      accessToken: 'PAGE_TOKEN',
      accessExpiresAt: null,
      refreshToken: null,
      refreshExpiresAt: null,
    });
    await adminDb().execute(sql`
      insert into social_account_credentials (account_id, tenant_id, access_token_ciphertext)
      values (${created!.id}, ${tenant}, ${sealed.access})`);
  }
});

afterAll(async () => {
  vi.restoreAllMocks();
  delete process.env.META_APP_ID;
  delete process.env.META_APP_SECRET;
  await destroyWorkspace(tenantId, users);
  await destroyWorkspace(otherTenant, otherUsers);
});

let sequence = 0;
async function customerWrites(participant: string, text: string, page = PAGE) {
  sequence += 1;
  const raw = JSON.stringify({
    object: 'page',
    entry: [
      {
        id: page,
        time: Date.now(),
        messaging: [
          {
            sender: { id: participant },
            recipient: { id: page },
            timestamp: Date.now(),
            message: { mid: `notice-mid-${stamp}-${sequence}`, text },
          },
        ],
      },
    ],
  });
  const response = await metaWebhook(
    new Request('http://localhost:3000/api/webhooks/meta', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': `sha256=${createHmac('sha256', process.env.META_APP_SECRET!).update(raw).digest('hex')}`,
      },
      body: raw,
    }),
  );
  expect(response.status).toBe(200);
}

async function conversationId(participant: string, tenant = tenantId) {
  const [row] = await rows<{ id: string }>(sql`
    select id from social_conversations
    where tenant_id = ${tenant} and participant_id = ${participant}`);
  return row!.id;
}

async function notices(userId: string, tenant = tenantId) {
  return rows<{ title: string; url: string; read_at: string | null }>(sql`
    select title, url, read_at from notifications
    where tenant_id = ${tenant} and user_id = ${userId} and type = 'new_message'
    order by created_at`);
}

const unread = async (userId: string, tenant = tenantId) =>
  (await notices(userId, tenant)).filter((notice) => notice.read_at === null).length;

describe('new message notices', () => {
  const ALEX = `notice-alex-${stamp}`;

  it('tells everyone who may reply when an unassigned conversation gets a message, and only them', async () => {
    await customerWrites(ALEX, 'Do you have a table for six tonight?');
    const id = await conversationId(ALEX);

    for (const person of [ownerId, managerId]) {
      const [notice] = await notices(person);
      expect(notice?.url).toBe(`/social/${id}`);
      expect(notice?.title).toBe('A customer sent a new Messenger message');
    }
    // Staff cannot read the inbox, and support access is not the business's own team.
    expect(await notices(staffId)).toHaveLength(0);
    expect(await notices(supportId)).toHaveLength(0);
  });

  it("never tells another business's people about the message", async () => {
    expect(await notices(otherOwnerId, otherTenant)).toHaveLength(0);
  });

  it('never puts what the customer wrote in the notice', async () => {
    const all = [...(await notices(ownerId)), ...(await notices(managerId))];
    expect(all.length).toBeGreaterThan(0);
    for (const notice of all) expect(notice.title).not.toMatch(/table|six|tonight/i);
  });

  it('raises no second notice while the first is still unread', async () => {
    await customerWrites(ALEX, 'Around 7pm?');
    await customerWrites(ALEX, 'Thanks!');
    expect(await notices(ownerId)).toHaveLength(1);
    expect(await notices(managerId)).toHaveLength(1);
  });

  it('reads the notice when the person opens the conversation, and the next message raises a new one', async () => {
    const id = await conversationId(ALEX);
    await markConversationRead(manager, id);
    expect(await unread(managerId)).toBe(0);
    // Only the person who opened it: a colleague's notice stays unread.
    expect(await unread(ownerId)).toBe(1);

    await customerWrites(ALEX, 'One more question');
    expect(await notices(managerId)).toHaveLength(2);
    expect(await unread(managerId)).toBe(1);
    expect(await notices(ownerId)).toHaveLength(1);
  });

  it('tells only the assignee once a conversation is assigned', async () => {
    const id = await conversationId(ALEX);
    await markConversationRead(owner, id);
    await markConversationRead(manager, id);
    await adminDb().execute(sql`
      update social_conversations set assigned_user_id = ${managerId} where id = ${id}`);

    await customerWrites(ALEX, 'Are you there?');
    expect(await unread(managerId)).toBe(1);
    expect(await unread(ownerId)).toBe(0);
  });

  it('tells everyone who may reply when the assignee can no longer read the inbox', async () => {
    const id = await conversationId(ALEX);
    await markConversationRead(manager, id);
    await adminDb().execute(sql`
      update social_conversations set assigned_user_id = ${staffId} where id = ${id}`);

    await customerWrites(ALEX, 'Hello?');
    expect(await notices(staffId)).toHaveLength(0);
    expect(await unread(ownerId)).toBe(1);
    expect(await unread(managerId)).toBe(1);
  });

  it("tells the other business's own team about its own customers", async () => {
    const BO = `notice-bo-${stamp}`;
    await customerWrites(BO, 'Hi there', OTHER_PAGE);
    const id = await conversationId(BO, otherTenant);
    const [notice] = await notices(otherOwnerId, otherTenant);
    expect(notice?.url).toBe(`/social/${id}`);
    // ...and nobody in the first business hears of it.
    for (const person of [ownerId, managerId]) {
      expect((await notices(person)).some((item) => item.url === `/social/${id}`)).toBe(false);
    }
  });

  it('tells nobody while the Social inbox feature is switched off', async () => {
    const SAM = `notice-sam-${stamp}`;
    await adminDb().execute(sql`
      update tenants set features = array_remove(features, 'social') where id = ${tenantId}`);
    try {
      await customerWrites(SAM, 'Anyone?');
      const id = await conversationId(SAM);
      for (const person of [ownerId, managerId]) {
        expect((await notices(person)).some((item) => item.url === `/social/${id}`)).toBe(false);
      }
    } finally {
      await adminDb().execute(sql`
        update tenants set features = array_append(features, 'social') where id = ${tenantId}`);
    }
  });
});
