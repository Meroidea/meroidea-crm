import { createBrowserClient } from '@supabase/ssr';

import { publicEnv } from '@/lib/env.public';
import { finishDocumentUploadAction, startDocumentUploadAction } from '@/modules/documents/actions';
import {
  MAX_RECORD_FILE_BYTES,
  RECORD_FILE_FORMATS,
  recordFileExtension,
} from '@/modules/documents/formats';

export type UploadTarget = {
  requirementId: string | null;
  contactId: string | null;
  opportunityId: string | null;
  viaOpportunityId: string | null;
};

/** A reason the browser can give before sending anything; the server checks again. */
export function fileProblem(file: File): string | null {
  if (!recordFileExtension(file.name)) {
    return 'Use a PDF, a photo (JPEG, PNG, WebP or HEIC) or a Word document.';
  }
  if (file.size === 0) return 'That file is empty.';
  if (file.size > MAX_RECORD_FILE_BYTES) return 'Files can be up to 15 MB.';
  return null;
}

/** Sends one file through the two-step upload: ticket, bytes straight to storage, check. */
export async function sendFile(file: File, target: UploadTarget): Promise<string | null> {
  const problem = fileProblem(file);
  const extension = recordFileExtension(file.name);
  if (problem || !extension) return problem;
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
  if (sent.error) return 'The upload did not complete. Try again.';
  const saved = await finishDocumentUploadAction({
    ...target,
    fileName: file.name,
    path: ticket.data.path,
  });
  return saved.ok ? null : saved.error.message;
}
