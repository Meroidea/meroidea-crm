import 'server-only';

import { notFound, redirect } from 'next/navigation';

import { AppError } from '@/lib/errors';
import { isPlatformOwnerEmail, platformOwnerEmails } from '@/server/platform-owners';
import { getSignedIn } from '@/server/session';

export type PlatformAdmin = { userId: string; email: string };

export { isPlatformOwnerEmail, platformOwnerEmails };

/**
 * The signed-in person, if they are a platform owner: someone who runs Meroidea itself and may
 * see and manage every business on it (ADR-029). Identity comes from the auth server, never
 * from a cookie's contents, and the list of owners never reaches the browser. A password alone is
 * not enough: they must have used their authenticator app in this session (ADR-144).
 */
export async function getPlatformAdmin(): Promise<PlatformAdmin | null> {
  const signedIn = await getSignedIn();
  if (!signedIn || signedIn.needs) return null;
  const { user } = signedIn;
  const email = user.email?.toLowerCase();
  if (!email || !user.email_confirmed_at) return null;
  return isPlatformOwnerEmail(email) ? { userId: user.id, email } : null;
}

/** For platform pages: sign-in for strangers, and "not found" for everyone who is not an owner. */
export async function requirePlatformAdmin(): Promise<PlatformAdmin> {
  const signedIn = await getSignedIn();
  if (!signedIn) redirect('/login');
  if (signedIn.needs) redirect('/two-step');
  const admin = await getPlatformAdmin();
  // Not found rather than forbidden: a business's staff should not learn this area exists.
  if (!admin) notFound();
  return admin;
}

/** For platform actions, which are public endpoints like any other action. */
export async function assertPlatformAdmin(): Promise<PlatformAdmin> {
  const admin = await getPlatformAdmin();
  if (!admin) throw new AppError('NOT_FOUND', 'Not found.');
  return admin;
}
