'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { AppError, toActionError, type ActionResult } from '@/lib/errors';
import { audit } from '@/server/audit';
import { getTenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { isPlatformOwnerEmail } from '@/server/platform-owners';
import { consumeRateLimit, rateLimitReached } from '@/server/rate-limit';
import { getSignedIn, type SignedIn } from '@/server/session';
import { createSupabaseServerClient } from '@/server/supabase/server';

import { twoStepCodeSchema } from './schemas';

/*
 * Two-step sign-in with an authenticator app (ADR-144). These run before a person has a
 * workspace, so they check the session themselves rather than through authedAction().
 */

const WRONG_CODE = 'That code is not right. Use the newest one in your app.';
const TOO_MANY = 'Too many wrong codes. Wait 15 minutes and try again.';

async function signedIn(): Promise<SignedIn> {
  const session = await getSignedIn();
  if (!session) throw new AppError('UNAUTHENTICATED', 'Please sign in again.');
  return session;
}

const wrongCode = () => new AppError('VALIDATION', WRONG_CODE, { code: [WRONG_CODE] });

/** Ten wrong codes in 15 minutes for one login, wherever they come from. */
async function checkCode(userId: string, code: string, factorIds: string[]): Promise<void> {
  const limit = { bucket: 'two-step', subject: userId, limit: 10, windowSeconds: 15 * 60 };
  if (await rateLimitReached(limit)) throw new AppError('RATE_LIMITED', TOO_MANY);
  const supabase = await createSupabaseServerClient();
  // Someone with a second device may be holding either one.
  for (const factorId of factorIds) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (!error) return;
    if (error.status === 429) throw new AppError('RATE_LIMITED', TOO_MANY);
  }
  await consumeRateLimit(limit);
  throw wrongCode();
}

const verified = (session: SignedIn) =>
  (session.user.factors ?? []).filter((factor) => factor.status === 'verified');

async function record(change: 'device_added' | 'device_removed'): Promise<void> {
  // A platform owner outside any business has no business log to write to.
  const ctx = await getTenantContext();
  if (!ctx) return;
  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'update',
      entityType: 'user',
      entityId: ctx.userId,
      context: { twoStep: change },
    }),
  );
}

async function answer<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    return { ok: false, error: toActionError(error) };
  }
}

/** The second step itself: the six digits, after the password. */
export async function enterTwoStepCodeAction(raw: unknown): Promise<ActionResult<null>> {
  return answer(async () => {
    const { code } = twoStepCodeSchema.parse(raw);
    const session = await signedIn();
    await checkCode(
      session.user.id,
      code,
      verified(session).map((factor) => factor.id),
    );
    return null;
  });
}

/** Makes the code to scan. Nothing changes until a first code from the app proves it worked. */
export async function startTwoStepAction(): Promise<
  ActionResult<{ factorId: string; qrCode: string; secret: string }>
> {
  return answer(async () => {
    const session = await signedIn();
    if (session.needs === 'code') throw new AppError('FORBIDDEN', 'Enter your code first.');
    const supabase = await createSupabaseServerClient();
    // Left over from a setup that was never finished.
    for (const factor of session.user.factors ?? []) {
      if (factor.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
    const used = new Set(verified(session).map((factor) => factor.friendly_name));
    let number = used.size + 1;
    while (used.has(`Device ${number}`)) number += 1;
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: `Device ${number}`,
      issuer: 'Meroidea',
    });
    if (error || !data) {
      console.error('[two-step] setup could not start', { code: error?.code });
      if (error?.code === 'mfa_totp_enroll_not_enabled') {
        // Only the platform owner can act on this, and may be locked out until they do.
        throw new AppError(
          'CONFLICT',
          'Authenticator apps are switched off. Turn on TOTP in Supabase, under Authentication, Multi-Factor.',
        );
      }
      throw new AppError('INTERNAL', 'Two-step sign-in could not be started. Try again later.');
    }
    return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
  });
}

export async function confirmTwoStepAction(raw: unknown): Promise<ActionResult<null>> {
  return answer(async () => {
    const { factorId, code } = twoStepCodeSchema.extend({ factorId: z.uuid() }).parse(raw);
    const session = await signedIn();
    if (session.needs === 'code') throw new AppError('FORBIDDEN', 'Enter your code first.');
    await checkCode(session.user.id, code, [factorId]);
    await record('device_added');
    revalidatePath('/settings/profile');
    return null;
  });
}

/** Takes a device off, with a current code: an unlocked computer alone should not be enough. */
export async function removeTwoStepAction(raw: unknown): Promise<ActionResult<null>> {
  return answer(async () => {
    const { factorId, code } = twoStepCodeSchema.extend({ factorId: z.uuid() }).parse(raw);
    const session = await signedIn();
    if (session.needs) throw new AppError('FORBIDDEN', 'Enter your code first.');
    const devices = verified(session);
    if (!devices.some((device) => device.id === factorId)) {
      throw new AppError('NOT_FOUND', 'That device was not found.');
    }
    if (devices.length === 1 && isPlatformOwnerEmail(session.user.email ?? '')) {
      throw new AppError('CONFLICT', 'Add another device before you remove this one.');
    }
    await checkCode(
      session.user.id,
      code,
      devices.map((device) => device.id),
    );
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    if (error) throw new AppError('INTERNAL', 'It could not be removed. Try again.');
    await record('device_removed');
    revalidatePath('/settings/profile');
    return null;
  });
}
