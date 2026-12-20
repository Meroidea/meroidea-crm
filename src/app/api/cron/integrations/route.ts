import { timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

import { syncDueMailboxes } from '@/modules/social/mailbox-sync';
import { drainWebhookDeliveries } from '@/modules/webhooks/outbound';
import { serverEnv } from '@/server/env';

export const maxDuration = 300;

function authorized(header: string | null): boolean {
  const secret = serverEnv().CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The daily integrations run (vercel.json, ADR-117): webhook deliveries still waiting in
 * businesses nobody opened today, and mailboxes nobody checked. Only the scheduler's secret may
 * call it.
 */
export async function GET(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const webhooks = await drainWebhookDeliveries({ limit: 100, deadlineMs: 60_000 });
  const mailboxes = await syncDueMailboxes({ deadlineMs: 200_000 });
  return NextResponse.json({ ok: true, data: { webhooks, mailboxes } });
}
