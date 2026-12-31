import 'server-only';

import { sql } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

import { AppError } from '@/lib/errors';
import { featureLabel, isFeatureKey, permissionAvailable, type FeatureKey } from '@/lib/features';
import { isTenantOpen } from '@/lib/tenant/status';
import { isAdminOnly, type Grant, type PermissionKey } from '@/lib/permissions/catalog';
import { resolveLabels, type Labels } from '@/lib/tenant/labels';
import { withAuthedSession, type SessionClaims } from '@/server/db/with-rls';
import { getPlatformAdmin } from '@/server/platform';
import { getSignedIn } from '@/server/session';

/** Names the business a multi-business person has open. */
export const ACTIVE_TENANT_COOKIE = 'meroidea_tenant';

/** Old enough for the business, too young, or no date of birth recorded yet (ADR-131). */
export type AgeStatus = 'ok' | 'under_age' | 'unknown';

export type TenantContext = {
  userId: string;
  email: string;
  tenantId: string;
  membershipId: string;
  roleKey: string;
  roleName: string;
  grants: Map<PermissionKey, Grant>;
  /** Users visible under `team` scope: colleagues in my team(s) and teams I manage, plus me. */
  teamUserIds: string[];
  claims: SessionClaims;
  /** True while a platform owner is inside this business on a temporary support seat. */
  isSupport: boolean;
  ageStatus: AgeStatus;
  tenant: {
    name: string;
    /** Registered name and business number, set only by the platform owner (ADR-047). */
    legalName: string | null;
    businessNumber: string | null;
    slug: string;
    timezone: string;
    currency: string;
    country: string | null;
    primaryColor: string | null;
    status: string;
    /** The youngest a person may be to use this workspace; set by the platform owner. */
    minimumUserAge: number;
    /** Features the platform owner has switched on for this business (ADR-029). */
    features: FeatureKey[];
    labels: Labels;
    settings: Record<string, unknown>;
    /** Set by the platform owner; when present, clocking in and out must happen within it. */
    clockLocation: { latitude: number; longitude: number; radiusMetres: number } | null;
  };
};

type ContextRow = {
  tenant_id: string;
  membership_id: string;
  role_key: string;
  role_name: string;
  tenant_name: string;
  tenant_slug: string;
  tenant_timezone: string;
  tenant_currency: string;
  tenant_country: string | null;
  tenant_primary_color: string | null;
  tenant_status: string;
  tenant_labels: unknown;
  tenant_settings: unknown;
  grants: Record<string, string>;
  tenant_features: string[] | null;
  is_support: boolean;
  location_latitude: string | null;
  location_longitude: string | null;
  clock_radius_metres: number;
  team_user_ids: string[] | null;
  tenant_legal_name: string | null;
  tenant_business_number: string | null;
  minimum_user_age: number;
  age_status: AgeStatus;
};

/**
 * Builds the context for an already-verified user in one database round trip
 * (app.my_context). Separate from the cookie-reading getTenantContext() so services can be
 * exercised in DB tests with a real session.
 */
export async function loadTenantContext(
  claims: SessionClaims,
  preferredTenantId: string | null = null,
): Promise<TenantContext | null> {
  const rows = (await withAuthedSession(claims, (tx) =>
    tx.execute(sql`select * from app.my_context(${preferredTenantId})`),
  )) as unknown as ContextRow[];

  const row = rows[0];
  if (!row) return null;

  const features = (row.tenant_features ?? []).filter(isFeatureKey);

  // The database already leaves out grants whose feature is switched off (ADR-038). Checking
  // again here keeps pages, menus and actions correct even if the two catalogs ever drift.
  const grants = new Map<PermissionKey, Grant>();
  for (const [permission, scope] of Object.entries(row.grants ?? {})) {
    if (!permissionAvailable(permission, features)) continue;
    if (isAdminOnly(permission) && row.role_key !== 'owner') continue;
    grants.set(permission as PermissionKey, scope === 'true' ? true : (scope as Grant));
  }

  return {
    userId: claims.sub,
    email: claims.email ?? '',
    tenantId: row.tenant_id,
    membershipId: row.membership_id,
    roleKey: row.role_key,
    roleName: row.role_name,
    grants,
    teamUserIds: row.team_user_ids ?? [claims.sub],
    claims,
    isSupport: row.is_support,
    ageStatus: row.age_status,
    tenant: {
      name: row.tenant_name,
      legalName: row.tenant_legal_name,
      businessNumber: row.tenant_business_number,
      slug: row.tenant_slug,
      timezone: row.tenant_timezone,
      currency: row.tenant_currency,
      country: row.tenant_country,
      primaryColor: row.tenant_primary_color,
      status: row.tenant_status,
      minimumUserAge: row.minimum_user_age,
      features,
      labels: resolveLabels(row.tenant_labels),
      settings: (row.tenant_settings ?? {}) as Record<string, unknown>,
      clockLocation:
        row.location_latitude !== null && row.location_longitude !== null
          ? {
              latitude: Number(row.location_latitude),
              longitude: Number(row.location_longitude),
              radiusMetres: row.clock_radius_metres,
            }
          : null,
    },
  };
}

/** Resolved once per request. Returns null when nobody is signed in all the way. */
export const getTenantContext = cache(async (): Promise<TenantContext | null> => {
  const signedIn = await getSignedIn();
  // Someone who still owes their second step has no workspace until they finish it (ADR-144).
  if (!signedIn || signedIn.needs) return null;
  const { user } = signedIn;

  const claims: SessionClaims = { sub: user.id, role: 'authenticated', email: user.email };
  // Someone in more than one business (a platform owner giving support) chooses which one is
  // open; the choice is only honoured when they really are a member of it.
  const chosen = (await cookies()).get(ACTIVE_TENANT_COOKIE)?.value ?? null;
  const preferred = chosen && /^[0-9a-f-]{36}$/i.test(chosen) ? chosen : null;
  return (
    (await loadTenantContext(claims, preferred)) ?? (preferred ? loadTenantContext(claims) : null)
  );
});

/**
 * Why a business's own people cannot use it right now, or null when they can. A platform owner
 * on a support seat is never shut out, so they can help a business that is suspended or has not
 * yet accepted the service agreement (ADR-047).
 */
export function workspaceClosedReason(
  ctx: Pick<TenantContext, 'isSupport' | 'ageStatus' | 'tenant'>,
): 'suspended' | 'awaiting_agreement' | 'under_age' | 'date_of_birth_needed' | null {
  if (ctx.isSupport) return null;
  if (!isTenantOpen(ctx.tenant.status)) {
    // Suspended, cancelled, or any status added later: closed until someone decides otherwise.
    return ctx.tenant.status === 'awaiting_agreement' ? 'awaiting_agreement' : 'suspended';
  }
  // Too young for this business, or nobody knows yet: neither gets in (ADR-131).
  if (ctx.ageStatus === 'under_age') return 'under_age';
  return ctx.ageStatus === 'ok' ? null : 'date_of_birth_needed';
}

/**
 * The same for work done in someone's name while they are away: webhooks, automations, calendar
 * feeds. It carries on while they have yet to give their date of birth, which they are asked for
 * the next time they open Meroidea, and stops once they are known to be too young.
 */
export function closedToBackgroundWork(
  ctx: Pick<TenantContext, 'isSupport' | 'ageStatus' | 'tenant'>,
): boolean {
  const reason = workspaceClosedReason(ctx);
  return reason !== null && reason !== 'date_of_birth_needed';
}

/**
 * For pages: sends anyone without a workspace back to sign-in, a suspended business to a
 * notice, a business whose admin has not accepted the service agreement to one as well, and
 * someone too young, or whose date of birth is not known yet, to the age check.
 */
export async function requireTenantContext(): Promise<TenantContext> {
  const ctx = await getTenantContext();
  // A platform owner with no workspace of their own belongs in the console, not back at sign-in.
  if (!ctx) {
    if ((await getSignedIn())?.needs) redirect('/two-step');
    redirect((await getPlatformAdmin()) ? '/platform' : '/login');
  }
  const closed = workspaceClosedReason(ctx);
  if (closed === 'suspended') redirect('/suspended');
  if (closed === 'awaiting_agreement') redirect('/awaiting-agreement');
  if (closed) redirect('/age-check');
  return ctx;
}

export function hasFeature(ctx: TenantContext, feature: FeatureKey): boolean {
  return ctx.tenant.features.includes(feature);
}

/**
 * For sub-modules that share their permission with another (Orders with Suppliers): the permission alone would let a switched-off one through (ADR-118).
 */
export function requireFeature(ctx: TenantContext, feature: FeatureKey): void {
  if (!hasFeature(ctx, feature)) {
    throw new AppError(
      'FORBIDDEN',
      `${featureLabel(feature)} is not switched on for this business.`,
    );
  }
}

export function hasPermission(ctx: TenantContext, key: PermissionKey): boolean {
  return ctx.grants.has(key);
}

export function requirePermission(ctx: TenantContext, key: PermissionKey): void {
  if (!hasPermission(ctx, key)) {
    throw new AppError('FORBIDDEN', 'You do not have access to that.');
  }
}

/**
 * requirePermission for a page. Someone without the permission gets the workspace's "not found"
 * page (404). Thrown as an error it would be answered as a server fault (500), so a real fault
 * and an ordinary refusal would look the same to the person and in the error log.
 */
export function requirePageAccess(ctx: TenantContext, key: PermissionKey): void {
  if (!hasPermission(ctx, key)) notFound();
}
