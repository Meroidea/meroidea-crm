import 'server-only';

import { serverEnv } from '@/server/env';

/** The platform owners' emails, from the server environment only. */
export function platformOwnerEmails(): string[] {
  return (serverEnv().PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Whether an email belongs to a platform owner. A business must never create a login for one of
 * these addresses: platform owners are recognised by email, so whoever chose that login's
 * password would hold the platform console over every business.
 */
export function isPlatformOwnerEmail(email: string): boolean {
  return platformOwnerEmails().includes(email.trim().toLowerCase());
}
