import 'server-only';

import { sql } from 'drizzle-orm';

import type { AgeStatus, TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

/**
 * Records the signed-in person's date of birth and answers whether they are old enough for this
 * business (ADR-131). The database keeps only the first date given, writes the audit entry and
 * works out the age, so none of that depends on the caller.
 */
export async function declareDateOfBirth(
  ctx: TenantContext,
  dateOfBirth: string,
): Promise<AgeStatus> {
  const rows = (await withRls(ctx, (tx) =>
    tx.execute(
      sql`select app.declare_date_of_birth(${ctx.tenantId}, ${dateOfBirth}::date) as status`,
    ),
  )) as unknown as { status: AgeStatus }[];
  return rows[0]?.status ?? 'unknown';
}
