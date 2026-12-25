import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { resolveLabels } from '@/lib/tenant/labels';
import { listTwoStepMembers } from '@/modules/access/queries';
import { resetTwoStep, sendPasswordLink, setMemberStatus } from '@/modules/access/service';
import { updateLabels } from '@/modules/settings/workspace';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import {
  addMember,
  contextFor,
  createAuthUser,
  createWorkspace,
  destroyWorkspace,
  handedOver,
} from '../support/workspaces';

// Milestone 14 security review (ADR-059).

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let member: TenantContext;
let victimId: string;

/** Drizzle wraps driver errors, so the Postgres code lives on `cause`. */
async function sqlState(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    const wrapped = error as { code?: string; cause?: { code?: string } };
    return wrapped.cause?.code ?? wrapped.code ?? 'unknown';
  }
  return 'OK';
}

async function errorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof AppError ? error.code : String(error);
  }
  return 'OK';
}

beforeAll(async () => {
  const workspace = await createWorkspace(`Review Co ${stamp}`, mail('review-owner'));
  tenantId = workspace.tenantId;
  const memberId = await addMember(tenantId, mail('review-member'), 'Morgan Member', 'member');
  victimId = await createAuthUser(mail('review-victim'), 'Vic Elsewhere');
  userIds = [workspace.ownerId, memberId, victimId];
  owner = await contextFor(workspace.ownerId, tenantId);
  member = await contextFor(memberId, tenantId);
});

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, userIds);
});

describe('a person’s own profile', () => {
  it('lets them change their name and phone, never the email their login is known by', async () => {
    expect(
      await sqlState(() =>
        withRls(member, (tx) =>
          tx.execute(sql`update users set full_name = 'Morgan M.', phone = '0400 000 000'
                         where id = ${member.userId}`),
        ),
      ),
    ).toBe('OK');
    expect(
      await sqlState(() =>
        withRls(member, (tx) =>
          tx.execute(
            sql`update users set email = ${mail('review-victim')} where id = ${member.userId}`,
          ),
        ),
      ),
    ).toBe('42501');
  });

  it('makes a password link for the member’s own login, whatever their profile email says', async () => {
    // A profile email rewritten before migration 0067 must not turn the link into a sign-in for
    // whoever owns that address.
    await adminDb().execute(
      sql`update users set email = ${mail('review-victim')} where id = ${member.userId}`,
    );
    try {
      const link = new URL(handedOver(await sendPasswordLink(owner, member.userId)));
      const { data } = await createSupabaseAdminClient().auth.verifyOtp({
        token_hash: link.searchParams.get('token_hash') ?? '',
        type: 'recovery',
      });
      expect(data.user?.id).toBe(member.userId);
      expect(data.user?.id).not.toBe(victimId);
    } finally {
      await adminDb().execute(
        sql`update users set email = ${mail('review-member')} where id = ${member.userId}`,
      );
    }
  });
});

describe('a password link signs its holder in, so it is not a way up', () => {
  let keeper: TenantContext;

  beforeAll(async () => {
    // Someone trusted to add and remove people, without being an Admin.
    const id = await addMember(tenantId, mail('review-keeper'), 'Kim Keeper', 'manager');
    userIds.push(id);
    await adminDb().execute(sql`
      insert into role_permissions (tenant_id, role_id, permission, scope)
      select tenant_id, id, 'users.manage', null from roles
      where tenant_id = ${tenantId} and key = 'manager'
      on conflict do nothing`);
    keeper = await contextFor(id, tenantId);
  });

  it('is refused for an Admin unless an Admin asks', async () => {
    expect(await errorCode(() => sendPasswordLink(keeper, owner.userId))).toBe('FORBIDDEN');
    expect(await errorCode(() => sendPasswordLink(owner, owner.userId))).toBe('OK');
  });

  it('is never handed to someone who is not an Admin when the email does not go', async () => {
    expect(await errorCode(() => sendPasswordLink(keeper, member.userId))).toBe('INTERNAL');
    expect(await errorCode(() => sendPasswordLink(owner, member.userId))).toBe('OK');
  });
});

describe('two-step sign-in', () => {
  // As if the person had set up an authenticator app.
  const enrol = (userId: string) =>
    adminDb().execute(sql`
      insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
      values (gen_random_uuid(), ${userId}, 'Device 1', 'totp', 'verified', now(), now(), 'TEST')`);

  it('shows who has it on only to someone who manages people, in their own business', async () => {
    const other = await createWorkspace(`Review Two ${stamp}`, mail('review-two'));
    try {
      await enrol(member.userId);
      const elsewhere = await contextFor(other.ownerId, other.tenantId);
      expect([...(await listTwoStepMembers(owner))]).toEqual([member.userId]);
      expect((await listTwoStepMembers(elsewhere)).size).toBe(0);
      // The database says so too, whatever the caller forgot to check.
      const rows = (await withRls(member, (tx) =>
        tx.execute(sql`select app.members_with_two_step()`),
      )) as unknown as unknown[];
      expect(rows).toHaveLength(0);
      expect(await errorCode(() => resetTwoStep(elsewhere, member.userId))).toBe('NOT_FOUND');
    } finally {
      await destroyWorkspace(other.tenantId, [other.ownerId]);
    }
  });

  it('keeps the live inbox shut until the code is entered', async () => {
    // Asked straight of the database, as the live connection does, with a password or a code used.
    const allowed = async (aal: string) => {
      const [row] = (await adminDb().transaction(async (tx) => {
        const claims = JSON.stringify({ ...owner.claims, aal });
        await tx.execute(sql`select set_config('request.jwt.claims', ${claims}, true)`);
        return tx.execute(sql`select app.social_channel_allowed(${`social:${tenantId}`}) as ok`);
      })) as unknown as { ok: boolean }[];
      return row?.ok;
    };
    expect(await allowed('aal1')).toBe(true);
    await enrol(owner.userId);
    expect(await allowed('aal1')).toBe(false);
    expect(await allowed('aal2')).toBe(true);
    await adminDb().execute(sql`delete from auth.mfa_factors where user_id = ${owner.userId}`);
  });

  it('is reset by an Admin, for someone else, and by nobody else', async () => {
    expect(await errorCode(() => resetTwoStep(member, owner.userId))).toBe('FORBIDDEN');
    expect(await errorCode(() => resetTwoStep(owner, owner.userId))).toBe('CONFLICT');
    expect(await errorCode(() => resetTwoStep(owner, member.userId))).toBe('OK');
    expect((await listTwoStepMembers(owner)).size).toBe(0);
  });
});

describe('a login used outside the app', () => {
  // What the data API runs as: a signed-in person, with no business open.
  const direct = <T>(run: (tx: Parameters<Parameters<typeof withRls>[1]>[0]) => Promise<T>) =>
    adminDb().transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('request.jwt.claims', ${JSON.stringify(member.claims)}, true)`,
      );
      await tx.execute(sql`set local role authenticated`);
      return run(tx as unknown as Parameters<Parameters<typeof withRls>[1]>[0]);
    });

  it('sees its own details and nobody else’s', async () => {
    const rows = (await direct((tx) => tx.execute(sql`select id from users`))) as unknown as {
      id: string;
    }[];
    expect(rows.map((row) => row.id)).toEqual([member.userId]);
    const inside = (await withRls(member, (tx) =>
      tx.execute(sql`select id from users where id = ${owner.userId}`),
    )) as unknown as unknown[];
    expect(inside).toHaveLength(1);
  });

  it('cannot edit its profile around the app', async () => {
    const touched = (await direct((tx) =>
      tx.execute(
        sql`update users set full_name = 'Changed' where id = ${member.userId} returning id`,
      ),
    )) as unknown as unknown[];
    expect(touched).toHaveLength(0);
  });

  it('cannot move to another email address, which is what a login is known by', async () => {
    const email = mail('review-mover');
    const id = await createAuthUser(email, 'Mo Mover');
    userIds.push(id);
    const admin = createSupabaseAdminClient();
    const { error } = await admin.auth.admin.updateUserById(id, { email: mail('review-moved') });
    expect(error).not.toBeNull();
    const { data } = await admin.auth.admin.getUserById(id);
    expect(data.user?.email).toBe(email);
    // Everything else about the login still works.
    const changed = await admin.auth.admin.updateUserById(id, { password: 'kettle-moss-tram-9' });
    expect(changed.error).toBeNull();
  });
});

describe('workspace settings', () => {
  it('are saved under row-level security with an audit entry', async () => {
    const labels = { ...resolveLabels({}), opportunity: { singular: 'Deal', plural: 'Deals' } };
    await updateLabels(owner, labels);
    const [saved] = (await adminDb().execute(
      sql`select labels -> 'opportunity' ->> 'singular' as name from tenants where id = ${tenantId}`,
    )) as unknown as { name: string }[];
    expect(saved?.name).toBe('Deal');
    const audits = (await adminDb().execute(sql`
      select count(*)::int as n from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'tenant' and action = 'update'`)) as unknown as {
      n: number;
    }[];
    expect(audits[0]?.n).toBeGreaterThan(0);
  });

  it('cannot be changed without settings.manage, or who the business is changed at all', async () => {
    const touched = (await withRls(member, (tx) =>
      tx.execute(sql`update tenants set timezone = 'UTC' where id = ${tenantId} returning id`),
    )) as unknown as unknown[];
    expect(touched).toHaveLength(0);
    expect(
      await sqlState(() =>
        withRls(owner, (tx) =>
          tx.execute(sql`update tenants set name = 'Renamed' where id = ${tenantId}`),
        ),
      ),
    ).toBe('42501');
    expect(
      await sqlState(() =>
        withRls(owner, (tx) =>
          tx.execute(sql`update tenants set features = '{}' where id = ${tenantId}`),
        ),
      ),
    ).toBe('42501');
  });

  it('are refused to an admin switched off after their request began', async () => {
    const second = await addMember(tenantId, mail('review-manager'), 'Sam Second', 'manager');
    userIds.push(second);
    await adminDb().execute(sql`
      update tenant_memberships set role_id = (
        select id from roles where tenant_id = ${tenantId} and key = 'owner')
      where tenant_id = ${tenantId} and user_id = ${second}`);
    const stale = await contextFor(second, tenantId);
    await setMemberStatus(owner, { userId: second, status: 'deactivated' });
    expect(
      await errorCode(() =>
        updateLabels(stale, {
          ...resolveLabels({}),
          contact: { singular: 'Guest', plural: 'Guests' },
        }),
      ),
    ).toBe('FORBIDDEN');
  });
});
