import { createHmac, randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { POST as metaWebhook } from '@/app/api/webhooks/meta/route';
import { anonymizeContact } from '@/modules/contacts/privacy';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { listNotifications } from '@/modules/notifications/queries';
import { getConversation, listConversations } from '@/modules/social/queries';
import {
  assignConversation,
  linkConversationContact,
  markConversationRead,
} from '@/modules/social/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { writeSocialMedia } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Notices, reactions, unsent messages, tapped buttons and ad sources (ADR-128): signed webhooks
// through the real route, the real database and the real row-level security.

vi.hoisted(() => {
  process.env.META_APP_SECRET = 'meta-secret-0123456789abcdef';
});

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PAGE = `ev-page-${stamp}`;
const IG = `ev-ig-${stamp}`;
const WA = `ev-wa-${stamp}`;
const OTHER = `ev-other-${stamp}`;

let tenantId: string;
let otherTenant: string;
const users: string[] = [];
const otherUsers: string[] = [];
let owner: TenantContext;
let manager: TenantContext;
let staff: TenantContext;
let outsider: TenantContext;

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

async function post(body: unknown, secret = process.env.META_APP_SECRET!) {
  const raw = JSON.stringify(body);
  const response = await metaWebhook(
    new Request('http://localhost:3000/api/webhooks/meta', {
      method: 'POST',
      headers: {
        'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`,
      },
      body: raw,
    }),
  );
  return response.status;
}

const meta = (
  account: string,
  participant: string,
  item: Record<string, unknown>,
  at = Date.now(),
) => ({
  object: account === IG ? 'instagram' : 'page',
  entry: [
    {
      id: account,
      messaging: [
        { sender: { id: participant }, recipient: { id: account }, timestamp: at, ...item },
      ],
    },
  ],
});
const whatsapp = (message: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'waba',
      changes: [
        {
          field: 'messages',
          value: {
            metadata: { phone_number_id: WA },
            messages: [
              { from: '61400000077', timestamp: String(Math.floor(Date.now() / 1000)), ...message },
            ],
          },
        },
      ],
    },
  ],
});

async function conversation(participant: string, tenant = tenantId) {
  const [row] = await rows<{ id: string; unread_count: number; preview: string | null }>(sql`
    select id, unread_count, last_message_preview as preview from social_conversations
    where tenant_id = ${tenant} and participant_id = ${participant}`);
  return row!;
}
const threadOf = async (participant: string) =>
  (await getConversation(owner, (await conversation(participant)).id))!;
const noticesOf = async (ctx: TenantContext, conversationId: string) =>
  (await listNotifications(ctx)).filter((item) => item.url === `/social/${conversationId}`);

beforeAll(async () => {
  const one = await createWorkspace(`Events Co ${stamp}`, mail('ev-owner'));
  tenantId = one.tenantId;
  const two = await createWorkspace(`Events Other ${stamp}`, mail('ev-other'));
  otherTenant = two.tenantId;
  otherUsers.push(two.ownerId);
  const managerId = await addMember(tenantId, mail('ev-manager'), 'Morgan Manager', 'manager');
  const staffId = await addMember(tenantId, mail('ev-staff'), 'Sky Staff', 'member');
  users.push(one.ownerId, managerId, staffId);
  owner = await contextFor(one.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  staff = await contextFor(staffId, tenantId);
  outsider = await contextFor(two.ownerId, otherTenant);
  for (const [tenant, platform, external] of [
    [tenantId, 'facebook', PAGE],
    [tenantId, 'instagram', IG],
    [tenantId, 'whatsapp', WA],
    [otherTenant, 'facebook', OTHER],
  ]) {
    await adminDb().execute(sql`
      insert into social_accounts (tenant_id, platform, external_id, name)
      values (${tenant}, ${platform}, ${external}, 'Harbour Cafe')`);
  }
});

afterAll(async () => {
  delete process.env.META_APP_SECRET;
  await destroyWorkspace(tenantId, users);
  await destroyWorkspace(otherTenant, otherUsers);
});

describe('telling the team', () => {
  it('everyone who can reply gets one notice a conversation, without what was said', async () => {
    for (const n of [1, 2, 3]) {
      expect(
        await post(meta(PAGE, 'N1', { message: { mid: `n${n}-${stamp}`, text: 'Secret words' } })),
      ).toBe(200);
    }
    const { id } = await conversation('N1');
    for (const ctx of [owner, manager]) {
      const notices = await noticesOf(ctx, id);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ type: 'conversation_message', readAt: null });
      expect(JSON.stringify(notices)).not.toContain('Secret words');
    }
    // Not staff without the inbox, and nobody in another business.
    expect(await noticesOf(staff, id)).toEqual([]);
    expect(await noticesOf(outsider, id)).toEqual([]);
  });

  it('opening the conversation answers one’s own notice; the next message brings it back', async () => {
    const { id } = await conversation('N1');
    await markConversationRead(owner, id);
    expect((await noticesOf(owner, id))[0]?.readAt).not.toBeNull();
    expect((await noticesOf(manager, id))[0]?.readAt).toBeNull();
    // The manager opens it after the owner has read the messages.
    await markConversationRead(manager, id);
    expect((await noticesOf(manager, id))[0]?.readAt).not.toBeNull();

    await post(meta(PAGE, 'N1', { message: { mid: `n4-${stamp}`, text: 'Hello?' } }));
    const again = await noticesOf(owner, id);
    expect(again).toHaveLength(1);
    expect(again[0]?.readAt).toBeNull();
  });

  it('only the colleague looking after it is told once it is assigned', async () => {
    const { id } = await conversation('N1');
    await markConversationRead(owner, id);
    await markConversationRead(manager, id);
    await assignConversation(owner, { conversationId: id, userId: manager.userId });
    await post(meta(PAGE, 'N1', { message: { mid: `n5-${stamp}`, text: 'Still there?' } }));
    const unread = async (ctx: TenantContext) =>
      (await noticesOf(ctx, id)).filter(
        (item) => item.type === 'conversation_message' && item.readAt === null,
      ).length;
    expect(await unread(manager)).toBe(1);
    expect(await unread(owner)).toBe(0);
  });

  it('nobody is told while the inbox is switched off', async () => {
    const [before] = await rows<{ features: string[] }>(
      sql`select features from tenants where id = ${otherTenant}`,
    );
    await adminDb().execute(sql`
      update tenants set features = array(select f from unnest(features) f
        where f not in ('social', 'email_channel', 'live_chat')) where id = ${otherTenant}`);
    try {
      await post(meta(OTHER, 'OFF', { message: { mid: `off-${stamp}`, text: 'Hi' } }));
      const [count] = await rows<{ n: number }>(sql`
        select count(*)::int as n from notifications
        where tenant_id = ${otherTenant} and type = 'conversation_message'`);
      expect(count?.n).toBe(0);
    } finally {
      await adminDb().execute(sql`
        update tenants set features = array(select jsonb_array_elements_text(${JSON.stringify(before!.features)}::jsonb))
        where id = ${otherTenant}`);
    }
  });
});

describe('reactions', () => {
  it('show on the message, change, and come off; an older event never wins', async () => {
    const mid = `r1-${stamp}`;
    await post(meta(IG, 'R1', { message: { mid, text: 'Lovely food' } }));
    const unread = (await conversation('R1')).unread_count;
    const now = Date.now();
    const react = (emoji: string | null, at: number, participant = 'R1') =>
      post(
        meta(
          IG,
          participant,
          { reaction: { mid, action: emoji ? 'react' : 'unreact', ...(emoji ? { emoji } : {}) } },
          at,
        ),
      );
    const shown = async () => (await threadOf('R1')).messages[0]!.reactions;

    await react('❤️', now);
    await react('❤️', now);
    expect(await shown()).toMatchObject([{ by: 'customer', emoji: '❤️' }]);
    await react('😮', now + 2000);
    await react('👍', now + 1000);
    expect(await shown()).toMatchObject([{ by: 'customer', emoji: '😮' }]);
    await react(null, now + 3000);
    expect(await shown()).toEqual([]);
    // A reaction is not a message.
    expect((await conversation('R1')).unread_count).toBe(unread);
  });

  it('from another business’s account never reach this one’s message', async () => {
    const mid = `r1-${stamp}`;
    await post(meta(OTHER, 'R1', { reaction: { mid, action: 'react', emoji: '😠' } }));
    expect((await threadOf('R1')).messages[0]!.reactions).toEqual([]);
  });

  it('on WhatsApp too', async () => {
    const id = `wamid.r-${stamp}`;
    await post(whatsapp({ id, type: 'text', text: { body: 'Thanks' } }));
    await post(
      whatsapp({
        id: `wamid.r2-${stamp}`,
        type: 'reaction',
        reaction: { message_id: id, emoji: '🙏' },
      }),
    );
    const thread = await threadOf('61400000077');
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0]!.reactions).toMatchObject([{ by: 'customer', emoji: '🙏' }]);
  });
});

describe('a message the customer takes back', () => {
  it('loses its words and files everywhere, and only the fact stays', async () => {
    const mid = `u1-${stamp}`;
    const body = meta(IG, 'U1', { message: { mid, text: 'my card number is…' } });
    await post(body);
    const before = await conversation('U1');
    const [message] = await rows<{ id: string }>(
      sql`select id from social_messages where external_id = ${mid}`,
    );
    const path = `${tenantId}/social/${before.id}/${message!.id}/0-${randomUUID()}.png`;
    await writeSocialMedia(path, new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png');
    await adminDb().execute(sql`
      update social_messages set attachments = ${JSON.stringify([
        { type: 'image', state: 'stored', storagePath: path, mimeType: 'image/png' },
      ])}::jsonb where id = ${message!.id}`);
    const stored = async () =>
      (
        await rows<{ n: number }>(
          sql`select count(*)::int as n from storage.objects where bucket_id = 'social-media' and name = ${path}`,
        )
      )[0]?.n;
    expect(await stored()).toBe(1);

    expect(await post(meta(IG, 'U1', { message: { mid, is_deleted: true } }))).toBe(200);
    const thread = await threadOf('U1');
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0]).toMatchObject({ body: null, attachments: [], reactions: [] });
    expect(thread.messages[0]!.unsentAt).not.toBeNull();
    expect((await conversation('U1')).preview).toBe('Message unsent');
    expect(await stored()).toBe(0);
    expect((await listConversations(owner, { q: 'card number' }, 'social')).rows).toEqual([]);

    // Meta sending the original again does not bring it back.
    await post(body);
    expect((await threadOf('U1')).messages[0]!.body).toBeNull();
  });

  it('leaves the list’s words alone when a later message is showing', async () => {
    const at = Date.now();
    await post(meta(IG, 'U2', { message: { mid: `u2a-${stamp}`, text: 'First' } }, at));
    await post(meta(IG, 'U2', { message: { mid: `u2b-${stamp}`, text: 'Second' } }, at + 1000));
    await post(meta(IG, 'U2', { message: { mid: `u2a-${stamp}`, is_deleted: true } }, at + 2000));
    expect((await conversation('U2')).preview).toBe('Second');
  });

  it('is ignored without Meta’s signature', async () => {
    const gone = meta(IG, 'U2', { message: { mid: `u2b-${stamp}`, is_deleted: true } });
    expect(await post(gone, 'not-the-app-secret-0000')).toBe(403);
    expect((await threadOf('U2')).messages[1]!.body).toBe('Second');
  });
});

describe('buttons and ads', () => {
  it('a tapped button is a message, and the ad that opened the chat is remembered', async () => {
    await post(
      meta(PAGE, 'A1', {
        postback: {
          mid: `a1-${stamp}`,
          title: 'See the menu',
          payload: 'MENU',
          referral: {
            ad_id: '77',
            source: 'ADS',
            type: 'OPEN_THREAD',
            ads_context_data: { ad_title: 'Winter lunch' },
          },
        },
      }),
    );
    const thread = await threadOf('A1');
    expect(thread.messages[0]).toMatchObject({ direction: 'inbound', body: 'See the menu' });
    expect(thread.conversation.lastInboundAt).not.toBeNull();
    expect(thread.conversation.referral).toMatchObject({ kind: 'ad', title: 'Winter lunch' });

    // Coming back through a link updates it; a stranger who never wrote starts nothing.
    const referral = { ref: 'flyer', source: 'SHORTLINK', type: 'OPEN_THREAD' };
    await post(meta(PAGE, 'A1', { referral }, Date.now() + 1000));
    expect((await threadOf('A1')).conversation.referral).toMatchObject({ ref: 'flyer' });
    await post(meta(PAGE, 'A-STRANGER', { referral }));
    expect(await conversation('A-STRANGER')).toBeUndefined();
  });
});

describe('who can write these, and erasing them', () => {
  it('a session can neither make up nor change reactions, unsending or a source', async () => {
    const [account] = await rows<{ id: string }>(
      sql`select id from social_accounts where external_id = ${PAGE}`,
    );
    const { id } = await conversation('A1');
    const attempt = (query: ReturnType<typeof sql>) =>
      withRls(owner, (tx) => tx.execute(query)).then(
        () => 'OK',
        (error: { code?: string; cause?: { code?: string } }) => error.cause?.code ?? error.code,
      );
    const insert = (columns: ReturnType<typeof sql>, values: ReturnType<typeof sql>) => sql`
      insert into social_messages (tenant_id, conversation_id, account_id, direction, body, sent_at, status, sent_by_user_id${columns})
      values (${tenantId}, ${id}, ${account!.id}, 'outbound', 'x', now(), 'sending', ${owner.userId}${values})`;
    expect(await attempt(insert(sql`, reactions`, sql`, '[{"by":"customer","emoji":"👍"}]'`))).toBe(
      '42501',
    );
    expect(await attempt(insert(sql`, unsent_at`, sql`, now()`))).toBe('42501');
    expect(await attempt(insert(sql``, sql``))).toBe('OK');
    expect(
      await attempt(
        sql`update social_messages set unsent_at = now() where conversation_id = ${id}`,
      ),
    ).toBe('42501');
    expect(
      await attempt(sql`update social_messages set reactions = '[]' where conversation_id = ${id}`),
    ).toBe('42501');
    expect(
      await attempt(sql`update social_conversations set referral = null where id = ${id}`),
    ).toBe('42501');
  });

  it('erasing the person clears their reactions, their source and the notices naming them', async () => {
    const { id } = await conversation('A1');
    await post(
      meta(PAGE, 'A1', { reaction: { mid: `a1-${stamp}`, action: 'react', emoji: '👍' } }),
    );
    expect(await noticesOf(owner, id)).toHaveLength(1);
    const contact = await createContact(
      owner,
      createContactSchema.parse({ firstName: 'Erin', lastName: 'Erased', confirmDuplicate: true }),
    );
    await linkConversationContact(owner, { conversationId: id, contactId: contact.id });
    await anonymizeContact(owner, contact.id);
    const thread = await threadOf('A1');
    expect(thread.conversation.referral).toBeNull();
    expect(thread.messages.every((message) => message.reactions.length === 0)).toBe(true);
    expect(await noticesOf(owner, id)).toEqual([]);
  });
});
