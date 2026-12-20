import 'server-only';

import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { organizations } from '@/db/schema';
import { diffChanges } from '@/lib/audit-diff';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import type { OrganizationInput, UpdateOrganizationInput } from './schemas';

async function loadForWrite(tx: Tx, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select()
    .from(organizations)
    .where(
      and(
        eq(organizations.tenantId, ctx.tenantId),
        eq(organizations.id, id),
        isNull(organizations.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That record was not found.');
  return row;
}

export async function createOrganization(
  ctx: TenantContext,
  input: OrganizationInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'organizations.manage');
  return withRls(ctx, async (tx) => {
    const [created] = await tx
      .insert(organizations)
      .values({
        tenantId: ctx.tenantId,
        ...input,
        ownerUserId: ctx.userId,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .returning({ id: organizations.id });
    if (!created) throw new AppError('INTERNAL', 'Could not save the record.');
    await audit(tx, ctx, { action: 'create', entityType: 'organization', entityId: created.id });
    return created;
  });
}

export async function updateOrganization(
  ctx: TenantContext,
  input: UpdateOrganizationInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'organizations.manage');
  return withRls(ctx, async (tx) => {
    const { id, ...fields } = input;
    const existing = await loadForWrite(tx, ctx, id);
    const changes = diffChanges(existing, fields);
    if (Object.keys(changes).length === 0) return { id };

    await tx
      .update(organizations)
      .set({ ...fields, updatedBy: ctx.userId })
      .where(and(eq(organizations.tenantId, ctx.tenantId), eq(organizations.id, id)));
    await audit(tx, ctx, { action: 'update', entityType: 'organization', entityId: id, changes });
    return { id };
  });
}

export async function deleteOrganization(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'organizations.manage');
  return withRls(ctx, async (tx) => {
    await loadForWrite(tx, ctx, id);
    await tx
      .update(organizations)
      .set({ deletedAt: new Date(), updatedBy: ctx.userId })
      .where(and(eq(organizations.tenantId, ctx.tenantId), eq(organizations.id, id)));
    await audit(tx, ctx, { action: 'delete', entityType: 'organization', entityId: id });
    return { id };
  });
}

type OrganizationRow = typeof organizations.$inferSelect;

function pgCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string }; code?: string } | null) ?? null;
  return cause?.code ?? cause?.cause?.code;
}

/** Fields the kept organization takes from the duplicate only where it has nothing. */
const ORGANIZATION_FILL = [
  'type',
  'email',
  'phone',
  'website',
  'domain',
  'industry',
  'companySize',
  'linkedinUrl',
  'addressLine',
  'city',
  'region',
  'country',
  'ownerUserId',
] as const satisfies readonly (keyof OrganizationRow)[];

export function mergedOrganizationValues(
  keep: OrganizationRow,
  drop: OrganizationRow,
): Partial<OrganizationRow> {
  const next: Partial<OrganizationRow> = {};
  const blank = (value: unknown) => value === null || value === undefined || value === '';
  for (const field of ORGANIZATION_FILL) {
    if (blank(keep[field]) && !blank(drop[field])) {
      (next as Record<string, unknown>)[field] = drop[field];
    }
  }
  const custom = {
    ...(drop.customFields as Record<string, unknown>),
    ...(keep.customFields as Record<string, unknown>),
  };
  if (Object.keys(custom).length > Object.keys(keep.customFields as object).length) {
    next.customFields = custom;
  }
  return next;
}

/**
 * Folds a duplicate organization into another (ADR-117): the kept one takes the duplicate's
 * details where it has none, and its people, opportunities, items, tickets, activities and partner
 * record move across. The duplicate is then deleted (soft, so the audit trail still resolves it).
 */
export async function mergeOrganizations(
  ctx: TenantContext,
  input: { keepId: string; dropId: string },
): Promise<{ id: string }> {
  requirePermission(ctx, 'organizations.merge');
  requirePermission(ctx, 'organizations.manage');
  if (input.keepId === input.dropId) {
    throw new AppError('VALIDATION', 'Choose two different organizations.');
  }
  return withRls(ctx, async (tx) => {
    // Locked in id order, so two merges of the same pair can't deadlock.
    const rows = await tx
      .select()
      .from(organizations)
      .where(
        and(
          eq(organizations.tenantId, ctx.tenantId),
          inArray(organizations.id, [input.keepId, input.dropId]),
          isNull(organizations.deletedAt),
        ),
      )
      .orderBy(organizations.id)
      .for('update');
    const keep = rows.find((row) => row.id === input.keepId);
    const drop = rows.find((row) => row.id === input.dropId);
    if (!keep || !drop) throw new AppError('NOT_FOUND', 'That record was not found.');

    const next = mergedOrganizationValues(keep, drop);
    try {
      await tx.execute(
        sql`select app.merge_organization_references(${keep.id}::uuid, ${drop.id}::uuid)`,
      );
    } catch (error) {
      if (pgCode(error) === '23505') {
        throw new AppError(
          'CONFLICT',
          'Both organizations are partners. Remove one partner record first, then merge.',
        );
      }
      throw error;
    }
    await tx
      .update(organizations)
      .set({ deletedAt: new Date(), updatedBy: ctx.userId })
      .where(and(eq(organizations.tenantId, ctx.tenantId), eq(organizations.id, drop.id)));
    if (Object.keys(next).length > 0) {
      await tx
        .update(organizations)
        .set({ ...next, updatedBy: ctx.userId })
        .where(and(eq(organizations.tenantId, ctx.tenantId), eq(organizations.id, keep.id)));
    }
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'organization',
      entityId: keep.id,
      context: { mergedFrom: drop.id, filledFields: Object.keys(next) },
    });
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'organization',
      entityId: drop.id,
      context: { mergedInto: keep.id },
    });
    return { id: keep.id };
  });
}
