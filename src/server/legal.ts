import 'server-only';

import { serverEnv } from './env';

/**
 * Who runs Meroidea, for the public legal pages (ADR-108). A missing detail is left out, never
 * shown as a placeholder; `complete` says whether everything a reviewer expects is set.
 */
export function legalOperator(): {
  name: string;
  abn: string | null;
  email: string | null;
  postalAddress: string | null;
  complete: boolean;
} {
  const env = serverEnv();
  return {
    name: env.LEGAL_ENTITY_NAME ?? 'Meroidea',
    abn: env.LEGAL_ABN ?? null,
    email: env.PRIVACY_EMAIL ?? null,
    postalAddress: env.LEGAL_POSTAL_ADDRESS ?? null,
    complete: Boolean(env.LEGAL_ENTITY_NAME && env.LEGAL_ABN && env.PRIVACY_EMAIL),
  };
}
