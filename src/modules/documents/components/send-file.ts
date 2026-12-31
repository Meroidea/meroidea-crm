import { createBrowserClient } from '@supabase/ssr';

import { uploadScan } from '@/components/upload/upload-scan';
import { authCookieOptions } from '@/lib/auth-cookies';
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
 * so the caller's busy state always ends. Shows the upload and the scan as they happen, and a
 * refused file's reason in the shared upload message.
 */
export async function sendFile(
  file: File,
  target: UploadTarget,
  { batch = false }: { batch?: boolean } = {},
): Promise<string | null> {
  const extension = recordFileExtension(file.name);
  let problem = fileProblem(file) ?? (extension ? null : UPLOAD_INTERRUPTED);
  if (!problem && extension) {
    try {
      problem = await sendChecked(file, extension, target, batch);
    } catch {
      problem = UPLOAD_INTERRUPTED;
    }
  }
  // A batch reports all its files together when it ends.
  if (batch) return problem;
  if (problem) await uploadScan.refused(file.name, problem);
  else await uploadScan.clean(file.name);
  return problem;
}

async function sendChecked(
  file: File,
  extension: NonNullable<ReturnType<typeof recordFileExtension>>,
  target: UploadTarget,
  batch: boolean,
): Promise<string | null> {
  if (!batch) uploadScan.uploading(file.name);
  const ticket = await startDocumentUploadAction({
    ...target,
    fileName: file.name,
    sizeBytes: file.size,
  });
  if (!ticket.ok) return ticket.error.message;
  const sent = await createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    cookieOptions: authCookieOptions,
  })
    .storage.from('documents')
    .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
      contentType: RECORD_FILE_FORMATS[extension].mimeType,
    });
  if (sent.error) return UPLOAD_INTERRUPTED;
  // The finish step checks the type, size and leading bytes and scans the file before saving.
  if (!batch) uploadScan.scanning(file.name);
  const saved = await finishDocumentUploadAction({
    ...target,
    fileName: file.name,
    path: ticket.data.path,
  });
  return saved.ok ? null : saved.error.message;
}
