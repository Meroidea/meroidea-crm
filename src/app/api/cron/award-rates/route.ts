import { timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

import { runDailyAwardRates } from '@/modules/hiring/award-daily';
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
 * The daily award rates run (vercel.json, ADR-140): early morning in Australia, after the Fair Work
 * Commission has published the day's changes. Only the scheduler's secret may call it.
 */
export async function GET(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const data = await runDailyAwardRates({ copyMs: 170_000, deadlineMs: 270_000 });
  return NextResponse.json({ ok: true, data });
}
