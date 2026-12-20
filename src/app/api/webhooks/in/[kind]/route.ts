import { NextResponse } from 'next/server';

import { kindForPath, receiveInbound } from '@/modules/webhooks/inbound';
import { PayloadTooLargeError, readJsonBody } from '@/server/request';

export const maxDuration = 30;

/** One day's totals or one invoice's status is small; anything bigger is not for us. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * Inbound webhooks (ADR-117): `POST /api/webhooks/in/pos-sales` and
 * `/api/webhooks/in/invoice-status`, with `Authorization: Bearer mwk_…`. The key alone decides
 * the business and the person the change is made as.
 */
export async function POST(request: Request, context: RouteContext<'/api/webhooks/in/[kind]'>) {
  const { kind: path } = await context.params;
  const kind = kindForPath(path);
  if (!kind) return NextResponse.json({ ok: false, error: 'Not found.' }, { status: 404 });

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(request, MAX_BODY_BYTES);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof PayloadTooLargeError ? 'That is too large.' : 'Send a JSON object.',
      },
      { status: error instanceof PayloadTooLargeError ? 413 : 400 },
    );
  }

  try {
    const result = await receiveInbound(kind, request.headers.get('authorization'), body);
    return NextResponse.json(result.body, { status: result.status, headers: noStore });
  } catch {
    // Never echo a driver error: it can carry what was sent.
    console.error('[webhooks-in] failed', { kind });
    return NextResponse.json(
      { ok: false, error: 'Something went wrong. Try again later.' },
      { status: 500, headers: noStore },
    );
  }
}

const noStore = { 'cache-control': 'no-store' };
