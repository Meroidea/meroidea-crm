'use server';

import { cookies, headers } from 'next/headers';

import { AppError, toActionError, type ActionResult } from '@/lib/errors';
import { frontDoorPath } from '@/lib/tenant/brand';
import { frontDoorTenantId } from '@/modules/settings/public';
import { ACTIVE_TENANT_COOKIE, getTenantContext } from '@/server/context';
import { consumeRateLimit, enforceRateLimit, rateLimitReached } from '@/server/rate-limit';
import { clientAddress } from '@/server/request';
import { createSupabaseServerClient } from '@/server/supabase/server';

import { signInSchema } from './schemas';

/**
 * Sign-in limits. Supabase's own per-address limit sees this server, not the person, so it would
 * either let one guesser try without end or lock everyone out at once. Wrong passwords are
 * counted per account and sender together, so a guesser locks out only themselves, never the
 * account's real owner; a much higher count per account alone stops guessing spread across
 * many senders. Every attempt is also counted per sender, which stops one sender trying many
 * accounts.
 */
const SIGN_IN_WINDOW_SECONDS = 15 * 60;
const SIGN_IN_FAILURES_PER_ACCOUNT_AND_SENDER = 10;
const SIGN_IN_FAILURES_PER_ACCOUNT = 100;
const SIGN_IN_ATTEMPTS_PER_ADDRESS = 40;
const SIGN_IN_LIMITED = 'Too many sign-in attempts. Wait 15 minutes and try again.';

export async function signInAction(raw: unknown): Promise<ActionResult<null>> {
  try {
    const input = signInSchema.parse(raw);
    const address = clientAddress(await headers());
    // Unknown addresses (no proxy header) are not counted together: that would be one shared
    // counter for everyone.
    if (address) {
      await enforceRateLimit(
        {
          bucket: 'sign-in:address',
          subject: address,
          limit: SIGN_IN_ATTEMPTS_PER_ADDRESS,
          windowSeconds: SIGN_IN_WINDOW_SECONDS,
        },
        SIGN_IN_LIMITED,
      );
    }
    const account = input.email.toLowerCase();
    const failureLimits = [
      {
        bucket: 'sign-in:account-sender',
        subject: `${account}|${address ?? 'unknown'}`,
        limit: SIGN_IN_FAILURES_PER_ACCOUNT_AND_SENDER,
        windowSeconds: SIGN_IN_WINDOW_SECONDS,
      },
      {
        bucket: 'sign-in:account',
        subject: account,
        limit: SIGN_IN_FAILURES_PER_ACCOUNT,
        windowSeconds: SIGN_IN_WINDOW_SECONDS,
      },
    ];
    for (const limit of failureLimits) {
      if (await rateLimitReached(limit)) throw new AppError('RATE_LIMITED', SIGN_IN_LIMITED);
    }

    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });
    if (error) {
      for (const limit of failureLimits) await consumeRateLimit(limit);
      // Deliberately vague: never disclose whether the address exists.
      throw new AppError('UNAUTHENTICATED', 'That email and password do not match.');
    }

    // Signed in at a business's own page: open that business. The choice is only honoured for
    // one of its members (getTenantContext), so naming another business here grants nothing.
    const tenantId = input.workspace ? await frontDoorTenantId(input.workspace) : null;
    if (tenantId) {
      (await cookies()).set(ACTIVE_TENANT_COOKIE, tenantId, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      });
    }

    return { ok: true, data: null };
  } catch (error) {
    return { ok: false, error: toActionError(error) };
  }
}

/** Signs out and says where to go: the business's own sign-in page when there is one. */
export async function signOutAction(): Promise<ActionResult<{ next: string }>> {
  const ctx = await getTenantContext().catch(() => null);
  const next = ctx && !ctx.isSupport ? frontDoorPath(ctx.tenant.slug) : '/login';
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  return { ok: true, data: { next } };
}
