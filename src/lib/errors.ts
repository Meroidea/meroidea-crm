import { z } from 'zod';

import '@/lib/plain-errors';

export const APP_ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION',
  'CONFLICT',
  'DUPLICATE',
  /** Too many requests from one sender or to one public form; try again later. */
  'RATE_LIMITED',
  /**
   * A platform's reply window has closed (social inbox, ADR-067): free text cannot be sent until
   * the customer writes again; on WhatsApp an approved template still can.
   */
  'WINDOW_EXPIRED',
  'INTERNAL',
] as const;

export type AppErrorCode = (typeof APP_ERROR_CODES)[number];

export type FieldErrors = Record<string, string[]>;

export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    readonly fieldErrors?: FieldErrors,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export type ActionError = { code: AppErrorCode; message: string; fieldErrors?: FieldErrors };

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };

/**
 * Whether an action failed in a way it is meant to: a rule it enforced (AppError) or input that
 * did not pass its schema (ZodError, which `toActionError` answers as VALIDATION). Every action
 * wrapper logs only the other kind, so the error log holds real faults, not people's typing. A
 * ZodError is also recognised by name, in case a dependency's own copy of Zod threw it.
 */
export function isExpectedActionError(error: unknown): boolean {
  return (
    error instanceof AppError ||
    error instanceof z.ZodError ||
    (error instanceof Error && error.name === 'ZodError')
  );
}

/**
 * Maps anything thrown inside an action to a client-safe error. Unknown errors become INTERNAL
 * with a generic message: their text can contain SQL, stack details or personal data.
 */
export function toActionError(error: unknown): ActionError {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
    };
  }
  if (error instanceof z.ZodError) {
    const fieldErrors: FieldErrors = {};
    for (const [field, messages] of Object.entries(z.flattenError(error).fieldErrors)) {
      if (Array.isArray(messages) && messages.length > 0) fieldErrors[field] = messages;
    }
    return {
      code: 'VALIDATION',
      message: 'Fix the highlighted fields, then try again.',
      fieldErrors,
    };
  }
  return {
    code: 'INTERNAL',
    message: 'That didn’t go through on our side. Wait a moment, then try again.',
  };
}
