'use server';

import { AppError, isExpectedActionError, toActionError, type ActionResult } from '@/lib/errors';
import { getTenantContext, workspaceClosedReason } from '@/server/context';

import { dateOfBirthSchema } from './schemas';
import { declareDateOfBirth } from './service';

/**
 * Not an authedAction: that wrapper refuses everything until the date is known. This one does
 * the opposite, answering only someone signed in whose date of birth is still missing.
 */
export async function submitDateOfBirthAction(
  raw: unknown,
): Promise<ActionResult<{ oldEnough: boolean }>> {
  try {
    const ctx = await getTenantContext();
    if (!ctx) throw new AppError('UNAUTHENTICATED', 'Please sign in again.');
    if (workspaceClosedReason(ctx) !== 'date_of_birth_needed') {
      throw new AppError('CONFLICT', 'Your date of birth is already recorded.');
    }
    const { dateOfBirth } = dateOfBirthSchema.parse(raw);
    const status = await declareDateOfBirth(ctx, dateOfBirth);
    return { ok: true, data: { oldEnough: status === 'ok' } };
  } catch (error) {
    // Driver errors echo query parameters, here a date of birth: log only the kind of failure.
    if (!isExpectedActionError(error)) {
      console.error('[age] failed', { name: error instanceof Error ? error.name : typeof error });
    }
    return { ok: false, error: toActionError(error) };
  }
}
