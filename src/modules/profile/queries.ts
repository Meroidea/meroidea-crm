import 'server-only';

import { eq, sql } from 'drizzle-orm';

import { userBirthDates, users } from '@/db/schema';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type MyProfile = {
  fullName: string;
  email: string;
  phone: string | null;
  /** The one they gave when they first signed in; only they can see it here. */
  dateOfBirth: string | null;
  /** They work here under an accepted contract, so name and phone can't change (ADR-134). */
  detailsFixed: boolean;
  roleName: string;
  businessName: string;
};

/** The signed-in person's own details; RLS returns only their row. */
export async function getMyProfile(ctx: TenantContext): Promise<MyProfile> {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        fullName: users.fullName,
        phone: users.phone,
        dateOfBirth: userBirthDates.dateOfBirth,
        detailsFixed: sql<boolean>`app.my_details_fixed()`,
      })
      .from(users)
      .leftJoin(userBirthDates, eq(userBirthDates.userId, users.id))
      .where(eq(users.id, ctx.userId))
      .limit(1),
  );
  return {
    fullName: row?.fullName ?? ctx.email,
    email: ctx.email,
    phone: row?.phone ?? null,
    dateOfBirth: row?.dateOfBirth ?? null,
    detailsFixed: row?.detailsFixed ?? false,
    roleName: ctx.roleName,
    businessName: ctx.tenant.name,
  };
}
