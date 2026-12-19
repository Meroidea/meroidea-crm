import 'server-only';

import { and, desc, eq, isNull, or } from 'drizzle-orm';

import { portalLinks, users } from '@/db/schema';
import { hasPermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { portalRecord } from './service';

export type PortalLinkRow = {
  id: string;
  opportunityId: string | null;
  createdAt: Date;
  expiresAt: Date;
  emailed: boolean;
  lastViewedAt: Date | null;
  revokedAt: Date | null;
  createdByName: string | null;
  live: boolean;
};

/**
 * The portal links shared with a person (or for one of their opportunities), newest first, for
 * the share dialog. Null without `portal.share`, when the record is outside the viewer's scope or
 * the person has been erased.
 * Links never show their address again: only its hash is stored.
 */
export async function getPortalShare(
  ctx: TenantContext,
  record: { contactId: string | null; opportunityId: string | null },
): Promise<{ links: PortalLinkRow[]; hasEmail: boolean } | null> {
  if (!hasPermission(ctx, 'portal.share')) return null;
  if (!record.contactId && !record.opportunityId) return null;
  return withRls(ctx, async (tx) => {
    const seen = await portalRecord(tx, ctx, record).catch(() => null);
    if (!seen) return null;
    const rows = await tx
      .select({
        id: portalLinks.id,
        opportunityId: portalLinks.opportunityId,
        createdAt: portalLinks.createdAt,
        expiresAt: portalLinks.expiresAt,
        emailed: portalLinks.emailed,
        lastViewedAt: portalLinks.lastViewedAt,
        revokedAt: portalLinks.revokedAt,
        createdByName: users.fullName,
      })
      .from(portalLinks)
      .leftJoin(users, eq(users.id, portalLinks.createdBy))
      .where(
        and(
          eq(portalLinks.tenantId, ctx.tenantId),
          eq(portalLinks.contactId, seen.contactId),
          // From an opportunity: its own links and the person's whole-portal links.
          seen.opportunityId
            ? or(
                isNull(portalLinks.opportunityId),
                eq(portalLinks.opportunityId, seen.opportunityId),
              )
            : undefined,
        ),
      )
      .orderBy(desc(portalLinks.createdAt))
      .limit(10);
    const now = Date.now();
    return {
      hasEmail: seen.email !== null,
      links: rows.map((row) => ({
        ...row,
        live: !row.revokedAt && row.expiresAt.getTime() > now,
      })),
    };
  });
}
