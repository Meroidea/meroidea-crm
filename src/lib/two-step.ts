/**
 * Two-step sign-in (ADR-144): what a session still owes. `code` when the person has an
 * authenticator app and this session has not used it, `setup` when they must have one and do not.
 */
export type TwoStepNeed = 'code' | 'setup' | null;

export function twoStepNeed(input: {
  /** An access token the auth server has already verified. */
  token: string;
  factors: { status: string }[];
  required: boolean;
}): TwoStepNeed {
  if (assuranceLevel(input.token) === 'aal2') return null;
  if (input.factors.some((factor) => factor.status === 'verified')) return 'code';
  return input.required ? 'setup' : null;
}

/** Anything unreadable counts as the lower level. */
function assuranceLevel(token: string): unknown {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { aal?: unknown };
    return payload.aal;
  } catch {
    return null;
  }
}
