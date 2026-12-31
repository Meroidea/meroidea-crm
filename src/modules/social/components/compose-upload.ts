'use client';

import { createBrowserClient } from '@supabase/ssr';

import { uploadScan } from '@/components/upload/upload-scan';
import { authCookieOptions } from '@/lib/auth-cookies';
import { publicEnv } from '@/lib/env.public';
import { checkComposeUploadAction, startComposeUploadAction } from '@/modules/social/actions';

import { MAX_COMPOSE_FILE_BYTES } from '../schemas';

const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

/**
 * Uploads one file to the writer's own Compose folder (ADR-090, ADR-091): a ticket for a path the
 * server chooses, then the bytes straight to storage, then the server's check of the file, the
 * threat scan included (ADR-109). The scan card shows each step and a refused file opens the
 * refusal dialog with the reason, so callers only drop it. Sending checks every file again.
 */
export async function uploadComposeFile(
  accountId: string,
  file: File,
): Promise<{ path: string } | { error: string }> {
  const refuse = async (message: string) => {
    await uploadScan.refused(file.name, message);
    return { error: message };
  };
  uploadScan.uploading(file.name);
  const ticket = await startComposeUploadAction({
    accountId,
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
  });
  if (!ticket.ok) return refuse(ticket.error.message);
  const uploaded = await createBrowserClient(
    publicEnv.supabaseUrl,
    publicEnv.supabasePublishableKey,
    { cookieOptions: authCookieOptions },
  )
    .storage.from('social-media')
    .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, { contentType: file.type });
  if (uploaded.error) {
    return refuse('The upload did not complete. Check your connection and try again.');
  }
  uploadScan.scanning(file.name);
  const checked = await checkComposeUploadAction({
    path: ticket.data.path,
    fileName: file.name,
    mimeType: file.type,
  });
  if (!checked.ok) return refuse(checked.error.message);
  // Awaited, so the next file's card never meets this one's "no threats found".
  await uploadScan.clean(file.name);
  return { path: ticket.data.path };
}

/** A file refused before it is uploaded (its type or size), shown like any other refusal. */
export async function refuseComposeFile(file: File, reason: string): Promise<void> {
  await uploadScan.refused(file.name, reason);
}

/** A picture for the text: checked here first for a quick answer, then uploaded and scanned. */
export async function uploadComposePicture(
  accountId: string,
  file: File,
): Promise<{ path: string } | { error: string }> {
  const refusal = !PICTURE_TYPES.includes(file.type)
    ? 'Pictures can be JPEG, PNG, GIF or WebP.'
    : file.size > MAX_COMPOSE_FILE_BYTES
      ? `Pictures can be up to ${MAX_COMPOSE_FILE_BYTES / 1024 / 1024} MB.`
      : null;
  if (refusal) {
    await refuseComposeFile(file, refusal);
    return { error: refusal };
  }
  return uploadComposeFile(accountId, file);
}
