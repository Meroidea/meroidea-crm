import 'server-only';

import { and, eq } from 'drizzle-orm';
import { cache } from 'react';

import { tenantMemberships, tenants } from '@/db/schema';
import { detectLogoType, LOGO_CONTENT_TYPES, logoVersion } from '@/lib/tenant/brand';
import { isTenantOpen } from '@/lib/tenant/status';
import { adminDb } from '@/server/db/admin';
import { readBrandingObject } from '@/server/storage';

/*
 * A business's front door (ADR-113): its own sign-in page at /w/<slug> and its logo. Nobody is
 * signed in yet, so this is the only settings code that may use the privileged connection. It
 * starts from the address's slug alone, returns only what the page shows (name, logo version,
 * colour), and treats an unknown business exactly like a closed one, so the page never tells a
 * visitor whether a suspended or unfinished business exists.
 */

export type FrontDoor = {
  slug: string;
  name: string;
  logoVersion: string | null;
  color: string | null;
};

const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{0,62}$/;

const lookup = cache(async (slug: string) => {
  if (!SLUG_SHAPE.test(slug)) return null;
  const [row] = await adminDb()
    .select({
      id: tenants.id,
      slug: tenants.slug,
      name: tenants.name,
      status: tenants.status,
      logoPath: tenants.logoPath,
      color: tenants.primaryColor,
    })
    .from(tenants)
    .where(eq(tenants.slug, slug))
    .limit(1);
  return row && isTenantOpen(row.status) ? row : null;
});

export async function findFrontDoor(slug: string): Promise<FrontDoor | null> {
  const row = await lookup(slug);
  if (!row) return null;
  return {
    slug: row.slug,
    name: row.name,
    logoVersion: logoVersion(row.logoPath),
    color: row.color,
  };
}

/**
 * The open business's logo, re-checked from its leading bytes before it is served. Null for an
 * unknown, closed or logo-less business, all answered the same way by the route.
 */
export async function readFrontDoorLogo(
  slug: string,
): Promise<{ bytes: Uint8Array; contentType: string; version: string } | null> {
  const row = await lookup(slug);
  const version = logoVersion(row?.logoPath);
  if (!row?.logoPath || !version) return null;
  const bytes = await readBrandingObject(row.logoPath);
  const type = bytes ? detectLogoType(bytes) : null;
  if (!bytes || !type) return null;
  return { bytes, contentType: LOGO_CONTENT_TYPES[type], version };
}

/**
 * The open business behind a front door, for the sign-in step only: the browser is then asked to
 * open that business, which getTenantContext() honours only for one of its members.
 */
export async function frontDoorTenantId(slug: string): Promise<string | null> {
  return (await lookup(slug))?.id ?? null;
}

/**
 * The business's look for a password email asked for at its front door, but only when the login
 * really is one of its active people: anyone else gets Meroidea's plain email, so the door never
 * puts a business's name in front of a stranger.
 */
export async function frontDoorBrandFor(
  slug: string,
  userId: string,
): Promise<(FrontDoor & { id: string }) | null> {
  const row = await lookup(slug);
  if (!row) return null;
  const [member] = await adminDb()
    .select({ id: tenantMemberships.id })
    .from(tenantMemberships)
    .where(
      and(
        eq(tenantMemberships.tenantId, row.id),
        eq(tenantMemberships.userId, userId),
        eq(tenantMemberships.status, 'active'),
        eq(tenantMemberships.isSupport, false),
      ),
    )
    .limit(1);
  if (!member) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    logoVersion: logoVersion(row.logoPath),
    color: row.color,
  };
}
