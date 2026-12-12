import { createBrowserClient } from '@supabase/ssr';

import { publicEnv } from '@/lib/env.public';
import { finishDocumentUploadAction, startDocumentUploadAction } from '@/modules/documents/actions';
import {
  RECORD_FILE_FORMATS,
  recordFileExtension,
  recordFileProblem,
} from '@/modules/documents/formats';

export type UploadTarget = {
  requirementId: string | null;
  contactId: string | null;
  opportunityId: string | null;
  viaOpportunityId: string | null;
};

/** A reason the browser can give before sending anything; the server checks again. */
export const fileProblem = (file: File) => recordFileProblem(file.name, file.size);

export const UPLOAD_INTERRUPTED =
  'The upload did not complete. Check your connection and try again.';

/**
 * Sends one file through the two-step upload: ticket, bytes straight to storage, check. Never
 * throws: a dropped connection or a server action the network refused comes back as a reason,
 * so the caller's busy state always ends.
 */
export async function sendFile(file: File, target: UploadTarget): Promise<string | null> {
  const problem = fileProblem(file);
  const extension = recordFileExtension(file.name);
  if (problem || !extension) return problem;
  try {
    return await sendChecked(file, extension, target);
  } catch {
    return UPLOAD_INTERRUPTED;
  }
}

async function sendChecked(
  file: File,
  extension: NonNullable<ReturnType<typeof recordFileExtension>>,
  target: UploadTarget,
): Promise<string | null> {
  const ticket = await startDocumentUploadAction({
    ...target,
    fileName: file.name,
    sizeBytes: file.size,
  });
  if (!ticket.ok) return ticket.error.message;
  const sent = await createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey)
    .storage.from('documents')
    .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
      contentType: RECORD_FILE_FORMATS[extension].mimeType,
    });
  if (sent.error) return UPLOAD_INTERRUPTED;
  const saved = await finishDocumentUploadAction({
    ...target,
    fileName: file.name,
    path: ticket.data.path,
  });
  return saved.ok ? null : saved.error.message;
}
