import { timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

import { runAllAutomations } from '@/modules/automations/runner';
import { serverEnv } from '@/server/env';

export const maxDuration = 60;

function authorized(header: string | null): boolean {
  const secret = serverEnv().CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Automations the clock starts, every hour (ADR-148, vercel.json `schedules`). Only the scheduler's secret may call it. */
export async function GET(request: Request) {
  if (!authorized(request.headers.get('authorization'))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return NextResponse.json({ ok: true, data: await runAllAutomations() });
}
