import 'server-only';

import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { rolePermissions, tenantMemberships, users } from '@/db/schema';
import type { PermissionKey } from '@/lib/permissions/catalog';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type MemberOption = { userId: string; fullName: string };

/** Active colleagues, for owner pickers and filters. */
export async function listActiveMembers(ctx: TenantContext): Promise<MemberOption[]> {
  return withRls(ctx, (tx) =>
    tx
      .select({ userId: tenantMemberships.userId, fullName: users.fullName })
      .from(tenantMemberships)
      .innerJoin(users, eq(users.id, tenantMemberships.userId))
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenantId),
          eq(tenantMemberships.status, 'active'),
          // A platform owner on support is visiting, not someone to give work to.
          eq(tenantMemberships.isSupport, false),
        ),
      )
      .orderBy(asc(users.fullName)),
  );
}

export async function getMyName(ctx: TenantContext): Promise<string> {
  const [row] = await withRls(ctx, (tx) =>
    tx.select({ fullName: users.fullName }).from(users).where(eq(users.id, ctx.userId)).limit(1),
  );
  return row?.fullName ?? ctx.email;
}

/** Record counts for the new-workspace checklist. RLS keeps them to this tenant. */
export async function getWorkspaceCounts(ctx: TenantContext) {
  const rows = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select
        (select count(*)::int from contacts where tenant_id = ${ctx.tenantId} and deleted_at is null) as contacts,
        (select count(*)::int from opportunities where tenant_id = ${ctx.tenantId} and deleted_at is null) as opportunities,
        (select count(*)::int from tasks where tenant_id = ${ctx.tenantId} and deleted_at is null) as tasks,
        (select count(*)::int from tenant_memberships where tenant_id = ${ctx.tenantId} and status = 'active') as members`),
  )) as unknown as { contacts: number; opportunities: number; tasks: number; members: number }[];
  return rows[0] ?? { contacts: 0, opportunities: 0, tasks: 0, members: 1 };
}

/** Active colleagues whose role grants a permission, for pickers such as an approver. */
export async function listMemberIdsWithPermission(
  ctx: TenantContext,
  permission: PermissionKey,
): Promise<string[]> {
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({ userId: tenantMemberships.userId })
      .from(tenantMemberships)
      .innerJoin(
        rolePermissions,
        and(
          eq(rolePermissions.tenantId, tenantMemberships.tenantId),
          eq(rolePermissions.roleId, tenantMemberships.roleId),
          eq(rolePermissions.permission, permission),
        ),
      )
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenantId),
          eq(tenantMemberships.status, 'active'),
          eq(tenantMemberships.isSupport, false),
        ),
      ),
  );
  return rows.map((row) => row.userId);
}

/** Active colleagues in one role (not support seats), e.g. everyone who is a Manager. */
export async function listMemberIdsInRole(ctx: TenantContext, roleId: string): Promise<string[]> {
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({ userId: tenantMemberships.userId })
      .from(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenantId),
          eq(tenantMemberships.roleId, roleId),
          eq(tenantMemberships.status, 'active'),
          eq(tenantMemberships.isSupport, false),
        ),
      ),
  );
  return rows.map((row) => row.userId);
}

/** Which of these people are active, non-support members, so work is never given to anyone else. */
export async function filterActiveMemberIds(
  ctx: TenantContext,
  userIds: string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({ userId: tenantMemberships.userId })
      .from(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, ctx.tenantId),
          inArray(tenantMemberships.userId, userIds),
          eq(tenantMemberships.status, 'active'),
          eq(tenantMemberships.isSupport, false),
        ),
      ),
  );
  return rows.map((row) => row.userId);
}
