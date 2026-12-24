import 'server-only';

import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';

import { employmentContracts, tenants } from '@/db/schema';
import { BUSINESS_TYPES } from '@/lib/features';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type AwardChoice = { code: string; name: string };
export type PastPosition = {
  title: string;
  award: AwardChoice;
  classification: string;
  classificationRef: string;
};
export type HiringDefaults = {
  /** The award to start with: the last one used here, else the usual one for this kind of business. */
  award: AwardChoice | null;
  /** True when it comes from the kind of business, so nobody here has chosen it yet. */
  awardIsSuggestion: boolean;
  /** Positions hired for before, with the award and level each was given. */
  positions: PastPosition[];
};

/** What the hire form can fill in by itself (ADR-137). Everything stays the admin's to change. */
export async function getHiringDefaults(ctx: TenantContext): Promise<HiringDefaults> {
  requirePermission(ctx, 'employees.manage');
  if (ctx.tenant.country !== 'AU') return { award: null, awardIsSuggestion: false, positions: [] };
  const { rows, industry } = await withRls(ctx, async (tx) => {
    const [tenant] = await tx
      .select({ industry: tenants.industry })
      .from(tenants)
      .where(eq(tenants.id, ctx.tenantId))
      .limit(1);
    const recent = await tx
      .select({
        title: employmentContracts.positionTitle,
        code: employmentContracts.awardCode,
        name: employmentContracts.awardName,
        classification: employmentContracts.classification,
        ref: employmentContracts.classificationRef,
      })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          isNull(employmentContracts.deletedAt),
          isNotNull(employmentContracts.awardCode),
          isNotNull(employmentContracts.classificationRef),
        ),
      )
      .orderBy(desc(employmentContracts.createdAt))
      .limit(200);
    return { rows: recent, industry: tenant?.industry ?? null };
  });

  const positions = new Map<string, PastPosition>();
  for (const row of rows) {
    const key = row.title.trim().toLowerCase();
    // A junior or apprentice level belongs to the person who held the job, not to the job.
    if (!row.code || !row.ref || positions.has(key) || !row.classification?.startsWith('Adult:')) {
      continue;
    }
    positions.set(key, {
      title: row.title.trim(),
      award: { code: row.code, name: row.name ?? row.code },
      classification: row.classification,
      classificationRef: row.ref,
    });
  }
  const last = rows[0];
  const usual = BUSINESS_TYPES.find((type) => type.key === industry)?.award ?? null;
  return {
    award: last?.code ? { code: last.code, name: last.name ?? last.code } : usual,
    awardIsSuggestion: !last?.code && usual !== null,
    positions: [...positions.values()].slice(0, 50),
  };
}
