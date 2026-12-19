'use server';

import { headers } from 'next/headers';

import { AppError, toActionError, type ActionResult } from '@/lib/errors';
import { clientAddress } from '@/server/request';

import { decideQuote, finishPortalUpload, startPortalUpload } from './public';
import { portalUploadFinishSchema, portalUploadStartSchema, quoteDecisionSchema } from './schemas';

/*
 * Called from the client portal by a customer who is not signed in (ADR-116). The link's secret,
 * carried in the input, is the credential; ./public.ts checks it before doing anything.
 */

async function requestMeta() {
  const list = await headers();
  return { ip: clientAddress(list), userAgent: list.get('user-agent') };
}

async function run<T>(work: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof Error && error.name === 'ZodError')) {
      console.error('[portal] customer action failed', {
        name: error instanceof Error ? error.name : typeof error,
      });
    }
    return { ok: false, error: toActionError(error) };
  }
}

export async function decideQuoteAction(
  raw: unknown,
): Promise<ActionResult<{ status: 'accepted' | 'declined' }>> {
  return run(async () => decideQuote(quoteDecisionSchema.parse(raw), await requestMeta()));
}

export async function startPortalUploadAction(
  raw: unknown,
): Promise<ActionResult<{ path: string; token: string }>> {
  return run(async () =>
    startPortalUpload(portalUploadStartSchema.parse(raw), await requestMeta()),
  );
}

export async function finishPortalUploadAction(raw: unknown): Promise<ActionResult<null>> {
  return run(async () => {
    await finishPortalUpload(portalUploadFinishSchema.parse(raw), await requestMeta());
    return null;
  });
}
