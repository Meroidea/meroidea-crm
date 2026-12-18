import 'server-only';

import { randomBytes } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { cache } from 'react';

import { tenants } from '@/db/schema';
import { AppError } from '@/lib/errors';
import {
  detectLogoType,
  LOGO_CONTENT_TYPES,
  LOGO_MAX_BYTES,
  LOGO_MAX_SIDE,
  frontDoorPath,
  logoDimensions,
  logoHref,
  logoVersion,
  readOnboarding,
  type Onboarding,
} from '@/lib/tenant/brand';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { serverEnv } from '@/server/env';
import { removeBrandingObjects, writeBrandingObject } from '@/server/storage';
import { refuseUnsafeUpload } from '@/server/upload-scan';

import { updateOwnTenant } from './workspace';

export type WorkspaceBrand = {
  /** Changes with every new logo; null when the business has none. */
  logoVersion: string | null;
  color: string | null;
  onboarding: Onboarding;
};

/** The active business's logo, colour and checklist state, read once per request under RLS. */
export const getWorkspaceBrand = cache(async (ctx: TenantContext): Promise<WorkspaceBrand> => {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        logoPath: tenants.logoPath,
        color: tenants.primaryColor,
        onboarding: tenants.onboarding,
      })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId))
      .limit(1),
  );
  return {
    logoVersion: logoVersion(row?.logoPath),
    color: row?.color ?? null,
    onboarding: readOnboarding(row?.onboarding),
  };
});

async function currentLogoPath(ctx: TenantContext): Promise<string | null> {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ logoPath: tenants.logoPath })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId))
      .limit(1),
  );
  return row?.logoPath ?? null;
}

/**
 * Replaces the business's logo. The file's kind comes from its leading bytes (PNG, JPEG or WebP;
 * never SVG, which can carry script), its size and declared dimensions are capped, and it is
 * scanned like every upload (ADR-109) before anything is stored. The path is chosen here, in the
 * business's own folder, and the database refuses any other shape (`tenants_logo_path_own`).
 */
export async function uploadLogo(ctx: TenantContext, file: File): Promise<{ version: string }> {
  requirePermission(ctx, 'settings.manage');
  if (file.size === 0) throw new AppError('VALIDATION', 'That file is empty.');
  if (file.size > LOGO_MAX_BYTES) {
    throw new AppError('VALIDATION', 'Choose a logo of 1 MB or less.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectLogoType(bytes);
  if (!type) throw new AppError('VALIDATION', 'Use a PNG, JPEG or WebP picture for the logo.');
  const size = logoDimensions(bytes, type);
  if (!size || size.width < 1 || size.height < 1) {
    throw new AppError('VALIDATION', 'That picture could not be read. Try saving it again.');
  }
  if (size.width > LOGO_MAX_SIDE || size.height > LOGO_MAX_SIDE) {
    throw new AppError(
      'VALIDATION',
      `Use a logo no larger than ${LOGO_MAX_SIDE} × ${LOGO_MAX_SIDE} pixels.`,
    );
  }
  await refuseUnsafeUpload({ bytes, type, area: 'logo', ctx });

  const previous = await currentLogoPath(ctx);
  const path = `${ctx.tenantId}/logo-${randomBytes(16).toString('hex')}.${type}`;
  await writeBrandingObject(path, bytes, LOGO_CONTENT_TYPES[type]);
  try {
    await updateOwnTenant(ctx, { logoPath: path }, { logo: [previous ? 'set' : null, 'set'] });
  } catch (cause) {
    await removeBrandingObjects([path]).catch(() => undefined);
    throw cause;
  }
  // The old file goes only once the new one is recorded; a failure here leaves a spare file in
  // the business's own folder, never a business without a logo.
  if (previous && previous !== path) await removeBrandingObjects([previous]).catch(() => undefined);
  return { version: logoVersion(path) ?? '' };
}

export async function removeLogo(ctx: TenantContext): Promise<{ id: string }> {
  requirePermission(ctx, 'settings.manage');
  const previous = await currentLogoPath(ctx);
  if (!previous) return { id: ctx.tenantId };
  await updateOwnTenant(ctx, { logoPath: null }, { logo: ['set', null] });
  await removeBrandingObjects([previous]).catch(() => undefined);
  return { id: ctx.tenantId };
}

/** The brand colour, already normalised to `#rrggbb` by the schema; null goes back to Meroidea's. */
export async function setBrandColor(
  ctx: TenantContext,
  color: string | null,
): Promise<{ id: string }> {
  requirePermission(ctx, 'settings.manage');
  if (color === ctx.tenant.primaryColor) return { id: ctx.tenantId };
  await updateOwnTenant(
    ctx,
    { primaryColor: color },
    { primaryColor: [ctx.tenant.primaryColor, color] },
  );
  return { id: ctx.tenantId };
}

/** Hides (or brings back) the setup checklist on the dashboard for every admin of the business. */
export async function setSetupChecklistHidden(
  ctx: TenantContext,
  hidden: boolean,
): Promise<{ id: string }> {
  requirePermission(ctx, 'settings.manage');
  const value = hidden ? new Date().toISOString() : null;
  await updateOwnTenant(
    ctx,
    {
      onboarding: sql`${tenants.onboarding} || ${JSON.stringify({ checklistHiddenAt: value })}::jsonb`,
    },
    { setupChecklist: [hidden ? 'shown' : 'hidden', hidden ? 'hidden' : 'shown'] },
  );
  return { id: ctx.tenantId };
}

/** The logo's full address, for emails; null when the business has none. */
export function absoluteLogoUrl(slug: string, version: string | null): string | null {
  return version ? new URL(logoHref(slug, version), serverEnv().APP_URL).toString() : null;
}

/** The business's own sign-in page, as a full address for emails and for copying. */
export function absoluteFrontDoorUrl(slug: string): string {
  return new URL(frontDoorPath(slug), serverEnv().APP_URL).toString();
}

/** How emails to the business's own people look: its name, colour and logo. */
export async function staffEmailSender(ctx: TenantContext) {
  const brand = await getWorkspaceBrand(ctx);
  return {
    kind: 'business' as const,
    name: ctx.tenant.name,
    color: ctx.tenant.primaryColor,
    logoUrl: absoluteLogoUrl(ctx.tenant.slug, brand.logoVersion),
  };
}
