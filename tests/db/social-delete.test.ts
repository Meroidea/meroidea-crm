import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { deleteAccountData, deleteConversation } from '@/modules/social/delete-service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { writeSocialMedia } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Deleting social conversations and a disconnected account's data for good (ADR-108), against the
// real database, RLS, the purge functions and storage.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

/** The SQLSTATE a direct call of a database function fails with, or 'OK'. */
async function sqlState(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const wrapped = error as { code?: string; cause?: { code?: string } };
    return wrapped.cause?.code ?? wrapped.code ?? 'unknown';
  }
  return 'OK';
}

let tenantId: string;
let otherTenant: string;
const users: string[] = [];
const otherUsers: string[] = [];
let owner: TenantContext;
let manager: TenantContext;
let outsider: TenantContext;
let pageId: string;
let sequence = 0;

async function account(platform: string, tenant = tenantId) {
  sequence += 1;
  const [row] = await rows<{ id: string }>(sql`
    insert into social_accounts (tenant_id, platform, external_id, name)
    values (${tenant}, ${platform}, ${`del-${platform}-${stamp}-${sequence}`}, 'Delete Co')
    returning id`);
  return row!.id;
}

/** A conversation with a customer message (with a stored photo) and a private note. */
async function conversation(accountId: string, tenant = tenantId) {
  const author = tenant === tenantId ? owner.userId : outsider.userId;
  sequence += 1;
  const [row] = await rows<{ id: string }>(sql`
    insert into social_conversations (tenant_id, account_id, participant_id, participant_name,
      last_message_at, last_inbound_at)
    values (${tenant}, ${accountId}, ${`psid-${stamp}-${sequence}`}, 'Kim Example', now(), now())
    returning id`);
  const id = row!.id;
  const path = `${tenant}/social/${id}/in-${sequence}.png`;
  await writeSocialMedia(path, Buffer.from('\x89PNG\r\n\x1a\nnot really a picture'), 'image/png');
  await adminDb().execute(sql`
    insert into social_messages (tenant_id, conversation_id, account_id, direction, body, sent_at,
      status, attachments, sent_by_user_id)
    values
      (${tenant}, ${id}, ${accountId}, 'inbound', 'Please delete my details', now(), 'received',
        ${JSON.stringify([{ type: 'image', state: 'stored', storagePath: path }])}::jsonb, null),
      (${tenant}, ${id}, ${accountId}, 'note', 'Customer asked to be erased', now(), 'sent',
        '[]'::jsonb, ${author})`);
  return { id, path };
}

const exists = async (table: 'social_conversations' | 'social_accounts', id: string) =>
  (await rows(sql`select 1 from ${sql.identifier(table)} where id = ${id}`)).length > 0;

const stored = async (path: string) =>
  (
    await rows(sql`
      select 1 from storage.objects where bucket_id = 'social-media' and name = ${path}`)
  ).length > 0;

beforeAll(async () => {
  const one = await createWorkspace(`Delete Co ${stamp}`, mail('delete-owner'));
  tenantId = one.tenantId;
  users.push(one.ownerId);
  const two = await createWorkspace(`Delete Other ${stamp}`, mail('delete-other'));
  otherTenant = two.tenantId;
  otherUsers.push(two.ownerId);
  const managerId = await addMember(tenantId, mail('delete-manager'), 'Morgan Manager', 'manager');
  users.push(managerId);
  owner = await contextFor(one.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  outsider = await contextFor(two.ownerId, otherTenant);
  pageId = await account('facebook');
});

afterAll(async () => {
  await destroyWorkspace(tenantId, users);
  await destroyWorkspace(otherTenant, otherUsers);
});

describe('deleting a conversation', () => {
  it('cannot be done without social.manage', async () => {
    const { id } = await conversation(pageId);
    await expectCode(() => deleteConversation(manager, id), 'FORBIDDEN');
    // ...nor by calling the database function directly.
    expect(
      await sqlState(() =>
        withRls(manager, (tx) =>
          tx.execute(sql`select app.social_purge_conversation(${id}::uuid)`),
        ),
      ),
    ).toBe('42501');
    expect(await exists('social_conversations', id)).toBe(true);
  });

  it("cannot delete another business's conversation", async () => {
    const { id } = await conversation(pageId);
    await expectCode(() => deleteConversation(outsider, id), 'NOT_FOUND');
    expect(
      await sqlState(() =>
        withRls(outsider, (tx) =>
          tx.execute(sql`select app.social_purge_conversation(${id}::uuid)`),
        ),
      ),
    ).toBe('P0002');
    expect(await exists('social_conversations', id)).toBe(true);
  });

  it('deletes its messages, notes and files, keeps a ticket made from it, and audits no words', async () => {
    const { id, path } = await conversation(pageId);
    const [ticket] = await rows<{ id: string }>(sql`
      insert into tickets (tenant_id, number, public_token, subject, conversation_id, requester_name)
      values (${tenantId}, 9101, ${`tok-${stamp}-delete-abcdefgh`}, 'From Messenger', ${id}, 'Kim')
      returning id`);
    expect(await stored(path)).toBe(true);

    expect(await deleteConversation(owner, id)).toEqual({ deleted: true });

    expect(await exists('social_conversations', id)).toBe(false);
    expect(
      await rows(sql`select 1 from social_messages where conversation_id = ${id}`),
    ).toHaveLength(0);
    expect(await stored(path)).toBe(false);
    const [kept] = await rows<{ conversation_id: string | null }>(sql`
      select conversation_id from tickets where id = ${ticket!.id}`);
    expect(kept).toEqual({ conversation_id: null });

    const [logged] = await rows<{ action: string; changes: unknown; context: unknown }>(sql`
      select action, changes, context from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'social_conversation' and entity_id = ${id}`);
    expect(logged?.action).toBe('delete');
    expect(JSON.stringify(logged)).not.toMatch(/delete my details|erased|Kim/);
  });

  it('refuses an email thread, which goes through the Bin', async () => {
    const inbox = await account('email');
    const { id } = await conversation(inbox);
    await expectCode(() => deleteConversation(owner, id), 'VALIDATION');
    expect(
      await sqlState(() =>
        withRls(owner, (tx) => tx.execute(sql`select app.social_purge_conversation(${id}::uuid)`)),
      ),
    ).toBe('P0002');
    expect(await exists('social_conversations', id)).toBe(true);
  });
});

describe("deleting a disconnected account's data", () => {
  it('is refused while the account is connected', async () => {
    const live = await account('instagram');
    await conversation(live);
    await expectCode(() => deleteAccountData(owner, live), 'CONFLICT');
    expect(await exists('social_accounts', live)).toBe(true);
  });

  it('cannot be done without social.manage, or by another business', async () => {
    const gone = await account('whatsapp');
    await adminDb().execute(sql`
      update social_accounts set disconnected_at = now(), status = 'disconnected' where id = ${gone}`);
    await expectCode(() => deleteAccountData(manager, gone), 'FORBIDDEN');
    await expectCode(() => deleteAccountData(outsider, gone), 'NOT_FOUND');
    expect(
      await sqlState(() =>
        withRls(outsider, (tx) => tx.execute(sql`select app.social_purge_account(${gone}::uuid)`)),
      ),
    ).toBe('P0002');
    expect(await exists('social_accounts', gone)).toBe(true);
  });

  it('deletes every conversation, file, template and token, and the account itself', async () => {
    const gone = await account('whatsapp');
    const first = await conversation(gone);
    const second = await conversation(gone);
    await adminDb().execute(sql`
      insert into social_message_templates (tenant_id, account_id, external_id, name, language,
        category, status, body)
      values (${tenantId}, ${gone}, ${`tpl-${stamp}-${sequence}`}, ${`order_ready_${sequence}`},
        'en', 'UTILITY', 'APPROVED', 'Your order is ready')`);
    await adminDb().execute(sql`
      update social_accounts set disconnected_at = now(), status = 'disconnected' where id = ${gone}`);
    // A conversation of another account in the same business is left alone.
    const other = await conversation(pageId);

    expect(await deleteAccountData(owner, gone)).toEqual({ conversations: 2 });

    expect(await exists('social_accounts', gone)).toBe(false);
    for (const item of [first, second]) {
      expect(await exists('social_conversations', item.id)).toBe(false);
      expect(await stored(item.path)).toBe(false);
    }
    expect(
      await rows(sql`select 1 from social_message_templates where account_id = ${gone}`),
    ).toHaveLength(0);
    expect(await exists('social_conversations', other.id)).toBe(true);
    expect(await stored(other.path)).toBe(true);

    const [logged] = await rows<{ context: { conversations?: number } }>(sql`
      select context from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'social_account' and entity_id = ${gone}`);
    expect(logged?.context.conversations).toBe(2);
  });
});
