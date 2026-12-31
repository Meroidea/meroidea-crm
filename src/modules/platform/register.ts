import 'server-only';

import { isValidAbn, isValidAcn, type RegisterMatch, type RegisterRecord } from '@/lib/abn';
import { AppError } from '@/lib/errors';
import {
  isAbnLookupConfigured,
  lookUpAbn,
  lookUpAcn,
  searchRegisterNames,
} from '@/server/abn-lookup';
import type { PlatformAdmin } from '@/server/platform';

/** Finding and checking a business on the Australian Business Register (ADR-150). */

export type RegisterAnswer =
  { kind: 'record'; record: RegisterRecord } | { kind: 'matches'; matches: RegisterMatch[] };

/** Eleven digits are an ABN, nine an ACN, and anything with a letter in it a name. */
export async function findOnRegister(admin: PlatformAdmin, query: string): Promise<RegisterAnswer> {
  void admin;
  if (/\p{L}/u.test(query)) return { kind: 'matches', matches: await searchRegisterNames(query) };
  const digits = query.replace(/\D/g, '');
  const isAbn = isValidAbn(digits);
  if (!isAbn && !isValidAcn(digits)) {
    throw new AppError(
      'VALIDATION',
      'That is not a valid ABN (11 digits) or ACN (9 digits). Check it for a typing error.',
    );
  }
  const record = await (isAbn ? lookUpAbn(digits) : lookUpAcn(digits));
  if (!record) throw new AppError('NOT_FOUND', 'The register has no business with that number.');
  return { kind: 'record', record };
}

/**
 * Checks an ABN as it is saved, since a passing check digit does not mean it was ever issued.
 * One the register says is cancelled or never issued is refused. When the register cannot be
 * asked, the save goes on: its outage must not stop the platform owner. What happened is
 * returned for the audit log either way.
 */
export async function checkAbnForSaving(
  businessNumber: string,
): Promise<{ abnCheck: string; registeredName?: string }> {
  if (!isAbnLookupConfigured()) return { abnCheck: 'not connected' };
  const refuse = (message: string) =>
    new AppError('CONFLICT', message, { businessNumber: [message] });
  let record: RegisterRecord | null;
  try {
    record = await lookUpAbn(businessNumber.replace(/\D/g, ''));
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { abnCheck: 'register unavailable' };
  }
  if (!record) throw refuse('The Australian Business Register has no such ABN.');
  if (!record.active) {
    throw refuse(
      `The Australian Business Register lists this ABN as ${record.status.toLowerCase()}.`,
    );
  }
  return { abnCheck: 'active', registeredName: record.entityName };
}
