'use server';

import { headers } from 'next/headers';

import { AppError, toActionError, type ActionResult } from '@/lib/errors';
import { clientAddress } from '@/server/request';

import { finishCustomerUpload, startCustomerUpload } from './public';
import { customerUploadFinishSchema, customerUploadStartSchema } from './schemas';

/*
 * Called from the upload page by a customer who is not signed in (ADR-106 §16). The link's
 * secret, carried in the input, is the credential; ./public.ts checks it before doing anything.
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
      console.error('[documents] customer upload failed', {
        name: error instanceof Error ? error.name : typeof error,
      });
    }
    return { ok: false, error: toActionError(error) };
  }
}

export async function startCustomerUploadAction(
  raw: unknown,
): Promise<ActionResult<{ path: string; token: string }>> {
  return run(async () =>
    startCustomerUpload(customerUploadStartSchema.parse(raw), await requestMeta()),
  );
}

export async function finishCustomerUploadAction(raw: unknown): Promise<ActionResult<null>> {
  return run(async () => {
    await finishCustomerUpload(customerUploadFinishSchema.parse(raw), await requestMeta());
    return null;
  });
}
