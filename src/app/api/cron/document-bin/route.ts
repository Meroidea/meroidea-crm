import { timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

import { purgeExpiredDocumentBin } from '@/modules/files/bin-sweep';
import { serverEnv } from '@/server/env';

export const maxDuration = 60;

function authorized(header: string | null): boolean {
  const secret = serverEnv().CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The daily document Bin sweep (vercel.json, ADR-110): documents in the Bin for more than 30 days
 * have their files removed for good. Only the scheduler's secret may call it.
 */
export async function GET(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const result = await purgeExpiredDocumentBin();
  return NextResponse.json({ ok: true, data: result });
}
