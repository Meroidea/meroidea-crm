import 'server-only';

import { and, asc, eq, inArray, isNull, lt, notExists, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { contacts, duplicateDismissals, organizations, users } from '@/db/schema';
import { scopeFilter } from '@/lib/permissions/scope';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import type { ContactSide, DuplicatePair, MatchReason, OrganizationSide } from './types';

/** How many pairs one look returns, per way of matching. Merging them brings up the next ones. */
const PAIRS_PER_REASON = 60;

/** Trigram similarity two names need, the same bar as the company-name check (0056). */
const NAME_SIMILARITY = 0.6;

type RawPair = { firstId: string; secondId: string; score: number };

function collect(
  into: Map<
    string,
    { firstId: string; secondId: string; reasons: Set<MatchReason>; score: number }
  >,
  rows: RawPair[],
  reason: MatchReason,
) {
  for (const row of rows) {
    const key = `${row.firstId}:${row.secondId}`;
    const existing = into.get(key);
    if (existing) {
      existing.reasons.add(reason);
      existing.score = Math.max(existing.score, Number(row.score));
    } else {
      into.set(key, { ...row, reasons: new Set([reason]), score: Number(row.score) });
    }
  }
}

const REASON_WEIGHT: Record<MatchReason, number> = { email: 3, phone: 3, domain: 2, name: 1 };

function ranked<T extends { reasons: MatchReason[]; score: number }>(pairs: T[]): T[] {
  const weight = (pair: T) => pair.reasons.reduce((sum, reason) => sum + REASON_WEIGHT[reason], 0);
  return pairs.sort((x, y) => weight(y) - weight(x) || y.score - x.score);
}

/**
 * Pairs of people that look like the same person: the same email, the same phone, or very
 * similar names. Only records the viewer may edit are compared (scope applies to both sides),
 * and pairs someone marked "not the same" are left out.
 */
export async function findContactDuplicatePairs(
  ctx: TenantContext,
): Promise<DuplicatePair<ContactSide>[]> {
  requirePermission(ctx, 'contacts.merge');
  requirePermission(ctx, 'contacts.edit');
  return withRls(ctx, async (tx) => {
    const a = alias(contacts, 'a');
    const b = alias(contacts, 'b');
    const visible = (t: typeof a | typeof b) =>
      and(
        eq(t.tenantId, ctx.tenantId),
        isNull(t.deletedAt),
        isNull(t.anonymizedAt),
        scopeFilter(ctx, 'contacts.edit', t, {
          alsoResponsible: [t.originatorUserId, t.handoverToUserId],
        }),
      );
    const notDismissed = notExists(
      tx
        .select({ one: sql`1` })
        .from(duplicateDismissals)
        .where(
          and(
            eq(duplicateDismissals.tenantId, ctx.tenantId),
            eq(duplicateDismissals.kind, 'contact'),
            eq(duplicateDismissals.firstId, a.id),
            eq(duplicateDismissals.secondId, b.id),
          ),
        ),
    );
    const pairs = (condition: SQL, score: SQL<number>) =>
      tx
        .select({ firstId: a.id, secondId: b.id, score })
        .from(a)
        .innerJoin(b, and(eq(b.tenantId, a.tenantId), lt(a.id, b.id), condition))
        .where(and(visible(a), visible(b), notDismissed))
        .limit(PAIRS_PER_REASON);

    const one = sql<number>`1`;
    const found = new Map<
      string,
      { firstId: string; secondId: string; reasons: Set<MatchReason>; score: number }
    >();
    collect(found, await pairs(sql`${b.emailNormalized} = ${a.emailNormalized}`, one), 'email');
    collect(found, await pairs(sql`${b.phoneE164} = ${a.phoneE164}`, one), 'phone');
    collect(
      found,
      await pairs(
        sql`${b.fullName} operator(extensions.%) ${a.fullName}
          and extensions.similarity(${a.fullName}, ${b.fullName}) > ${NAME_SIMILARITY}`,
        sql<number>`extensions.similarity(${a.fullName}, ${b.fullName})`,
      ),
      'name',
    );
    if (found.size === 0) return [];

    const sides = await contactSides(tx, ctx, [
      ...new Set([...found.values()].flatMap((pair) => [pair.firstId, pair.secondId])),
    ]);
    return ranked(
      [...found.values()].flatMap((pair) => {
        const first = sides.get(pair.firstId);
        const second = sides.get(pair.secondId);
        return first && second
          ? [{ first, second, reasons: [...pair.reasons], score: pair.score }]
          : [];
      }),
    );
  });
}

async function contactSides(
  tx: Tx,
  ctx: TenantContext,
  ids: string[],
): Promise<Map<string, ContactSide>> {
  const rows = await tx
    .select({
      id: contacts.id,
      name: contacts.fullName,
      email: contacts.email,
      phone: contacts.phone,
      companyName: contacts.companyName,
      ownerName: users.fullName,
      createdAt: contacts.createdAt,
    })
    .from(contacts)
    .leftJoin(users, eq(users.id, contacts.ownerUserId))
    .where(and(eq(contacts.tenantId, ctx.tenantId), inArray(contacts.id, ids)))
    .orderBy(asc(contacts.createdAt));
  return new Map(rows.map((row) => [row.id, { ...row, name: row.name ?? '' }]));
}

/**
 * Pairs of organizations that look like the same one: the same website, the same email, or very
 * similar names.
 */
export async function findOrganizationDuplicatePairs(
  ctx: TenantContext,
): Promise<DuplicatePair<OrganizationSide>[]> {
  requirePermission(ctx, 'organizations.merge');
  return withRls(ctx, async (tx) => {
    const a = alias(organizations, 'a');
    const b = alias(organizations, 'b');
    const visible = (t: typeof a | typeof b) =>
      and(eq(t.tenantId, ctx.tenantId), isNull(t.deletedAt));
    const notDismissed = notExists(
      tx
        .select({ one: sql`1` })
        .from(duplicateDismissals)
        .where(
          and(
            eq(duplicateDismissals.tenantId, ctx.tenantId),
            eq(duplicateDismissals.kind, 'organization'),
            eq(duplicateDismissals.firstId, a.id),
            eq(duplicateDismissals.secondId, b.id),
          ),
        ),
    );
    const pairs = (condition: SQL, score: SQL<number>) =>
      tx
        .select({ firstId: a.id, secondId: b.id, score })
        .from(a)
        .innerJoin(b, and(eq(b.tenantId, a.tenantId), lt(a.id, b.id), condition))
        .where(and(visible(a), visible(b), notDismissed))
        .limit(PAIRS_PER_REASON);

    const one = sql<number>`1`;
    const found = new Map<
      string,
      { firstId: string; secondId: string; reasons: Set<MatchReason>; score: number }
    >();
    collect(found, await pairs(sql`${b.domain} = ${a.domain}`, one), 'domain');
    collect(
      found,
      await pairs(sql`lower(trim(${b.email})) = lower(trim(${a.email}))`, one),
      'email',
    );
    collect(
      found,
      await pairs(
        sql`${b.name} operator(extensions.%) ${a.name}
          and extensions.similarity(${a.name}, ${b.name}) > ${NAME_SIMILARITY}`,
        sql<number>`extensions.similarity(${a.name}, ${b.name})`,
      ),
      'name',
    );
    if (found.size === 0) return [];

    const ids = [...new Set([...found.values()].flatMap((pair) => [pair.firstId, pair.secondId]))];
    const rows = await tx
      .select({
        id: organizations.id,
        name: organizations.name,
        email: organizations.email,
        website: organizations.website,
        city: organizations.city,
        createdAt: organizations.createdAt,
        people: sql<number>`(select count(*)::int from contact_organizations co
          where co.tenant_id = ${organizations.tenantId} and co.organization_id = ${organizations.id})`,
      })
      .from(organizations)
      .where(and(eq(organizations.tenantId, ctx.tenantId), inArray(organizations.id, ids)));
    const sides = new Map(rows.map((row) => [row.id, row]));
    return ranked(
      [...found.values()].flatMap((pair) => {
        const first = sides.get(pair.firstId);
        const second = sides.get(pair.secondId);
        return first && second
          ? [{ first, second, reasons: [...pair.reasons], score: pair.score }]
          : [];
      }),
    );
  });
}
