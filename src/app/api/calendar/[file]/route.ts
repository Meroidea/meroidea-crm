import { NextResponse } from 'next/server';

import { calendarFeedFor } from '@/modules/calendar/public';

/**
 * A person's private calendar feed (ADR-117), read by their calendar app. The address is the
 * credential: `/api/calendar/<token>.ics`. Kept out of the request log (next.config.ts).
 */
export async function GET(_request: Request, { params }: RouteContext<'/api/calendar/[file]'>) {
  const { file } = await params;
  const token = file.endsWith('.ics') ? file.slice(0, -4) : file;
  const result = await calendarFeedFor(token);
  if (result.kind === 'not_found') {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (result.kind === 'busy') {
    return new NextResponse('Too many requests', {
      status: 429,
      headers: { 'Retry-After': '3600', 'Cache-Control': 'no-store' },
    });
  }
  return new NextResponse(result.body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="meroidea.ics"',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
  });
}
