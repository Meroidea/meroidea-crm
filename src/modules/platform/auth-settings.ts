import 'server-only';

import { z } from 'zod';

import { publicEnv } from '@/lib/env.public';

/**
 * Whether strangers can make logins on the auth server itself (ADR-120). Closing sign-up in the
 * app is not enough: the auth server's own sign-up endpoint answers anyone holding the public key,
 * which every browser has. Logins are only ever made on the server with the secret key, so sign-up
 * must be off there too. That switch lives in the Supabase dashboard, outside this code, so the
 * platform console reads it back and warns while it is on.
 *
 * - `closed`: sign-up is off. Nothing to do.
 * - `open_confirmed`: anyone can register any address, but must confirm it by email first. They
 *   cannot take an address they do not receive mail for, but they can hold one, and a business
 *   then cannot add that person ("already has a login").
 * - `open_unconfirmed`: anyone can register any address and use it at once. A platform owner's
 *   address that has no login yet opens the platform console to whoever registers it first.
 * - `unknown`: the auth server could not be asked.
 */
export type SignupExposure = 'closed' | 'open_confirmed' | 'open_unconfirmed' | 'unknown';

const settingsSchema = z.object({
  disable_signup: z.boolean(),
  mailer_autoconfirm: z.boolean().optional(),
});

/** Reads the auth server's public settings. Unknown fields are ignored; a missing switch is unknown. */
export function signupExposure(settings: unknown): SignupExposure {
  const parsed = settingsSchema.safeParse(settings);
  if (!parsed.success) return 'unknown';
  if (parsed.data.disable_signup) return 'closed';
  // Treat a missing auto-confirm setting as the worse case: it cannot be shown to be safe.
  return parsed.data.mailer_autoconfirm === false ? 'open_confirmed' : 'open_unconfirmed';
}

/** Asks the auth server now. Never throws: an unreachable server is `unknown`, never `closed`. */
export async function readSignupExposure(): Promise<SignupExposure> {
  if (!publicEnv.supabaseUrl || !publicEnv.supabasePublishableKey) return 'unknown';
  try {
    const response = await fetch(new URL('/auth/v1/settings', publicEnv.supabaseUrl), {
      headers: { apikey: publicEnv.supabasePublishableKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return 'unknown';
    return signupExposure(await response.json());
  } catch {
    return 'unknown';
  }
}
