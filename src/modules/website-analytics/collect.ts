import 'server-only';

import { sql } from 'drizzle-orm';

import { websiteEvents } from '@/db/schema';
import { adminDb } from '@/server/db/admin';
import { consumeRateLimit } from '@/server/rate-limit';
import { clientAddress } from '@/server/request';

import { classifyArrival, deviceOf, looksAutomated } from './classify';
import type { WebsiteEventInput } from './schemas';

/*
 * Counting the public website (ADR-149). No session and no answer worth reading, so like every
 * public intake it has a limit per sender (ADR-039) and one across everyone, so a flood can
 * neither bury the figures nor fill the table. The address is used for that limit and not kept.
 */
const SENDER_HOURLY_LIMIT = 120;
const SITE_HOURLY_LIMIT = 20_000;
/** Long enough to compare a month with the same one a year before. */
const KEEP_MONTHS = 25;
const SWEEP_ONE_IN = 100;

/** Supabase's sign-in cookie: this browser belongs to someone who already uses Meroidea. */
const SIGNED_IN = /(?:^|;\s*)sb-[^=;]*-auth-token/;

/** Counts it, unless it is a program, someone signed in, or too much at once. */
export async function recordWebsiteEvent(
  input: WebsiteEventInput,
  headers: Headers,
): Promise<boolean> {
  const userAgent = headers.get('user-agent');
  if (looksAutomated(userAgent) || !userAgent) return false;
  // Customers' staff pass through the home page on their way to sign in; they are not prospects.
  if (SIGNED_IN.test(headers.get('cookie') ?? '')) return false;

  const window = { windowSeconds: 3600 };
  const within =
    (await consumeRateLimit({
      bucket: 'website-event',
      subject: clientAddress(headers),
      limit: SENDER_HOURLY_LIMIT,
      ...window,
    })) &&
    (await consumeRateLimit({
      bucket: 'website-event-all',
      subject: 'all',
      limit: SITE_HOURLY_LIMIT,
      ...window,
    }));
  if (!within) return false;

  const country = headers.get('x-vercel-ip-country');
  const db = adminDb();
  await db.insert(websiteEvents).values({
    kind: input.kind,
    path: input.path,
    isVisit: input.kind === 'page_view' && input.visit,
    ...classifyArrival(input.arrival),
    device: deviceOf(userAgent),
    country: country && /^[A-Z]{2}$/.test(country) ? country : null,
  });

  if (Math.floor(Math.random() * SWEEP_ONE_IN) === 0) await sweepWebsiteEvents();
  return true;
}

export async function sweepWebsiteEvents(): Promise<void> {
  await adminDb().execute(
    sql`delete from website_events where created_at < now() - make_interval(months => ${KEEP_MONTHS})`,
  );
}
