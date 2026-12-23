import 'server-only';

import { eq } from 'drizzle-orm';

import { userBirthDates, users } from '@/db/schema';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

export type MyProfile = {
  fullName: string;
  email: string;
  phone: string | null;
  /** The one they gave when they first signed in; only they can see it here. */
  dateOfBirth: string | null;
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
    roleName: ctx.roleName,
    businessName: ctx.tenant.name,
  };
}
