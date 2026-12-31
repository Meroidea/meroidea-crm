import { createBrowserClient } from '@supabase/ssr';

import { uploadScan } from '@/components/upload/upload-scan';
import { authCookieOptions } from '@/lib/auth-cookies';
import { publicEnv } from '@/lib/env.public';
import {
  RECORD_FILE_FORMATS,
  recordFileExtension,
  recordFileProblem,
} from '@/modules/documents/formats';
import { saveStaffDocumentAction, startStaffUploadAction } from '@/modules/staff-files/actions';

const INTERRUPTED = 'The upload did not complete. Check your connection and try again.';

type Input = Omit<Parameters<typeof saveStaffDocumentAction>[0], 'file'> & {
  employeeId: string | null;
};

/**
 * Saves a document, sending its file first when there is one: ticket, bytes straight to private
 * storage, then the check and the record together. Returns why it failed, or null.
 */
export async function saveWithFile(input: Input, file: File | null): Promise<string | null> {
  if (!file) {
    const saved = await saveStaffDocumentAction({ ...input, file: null }).catch(() => null);
    if (!saved) return INTERRUPTED;
    return saved.ok ? null : saved.error.message;
  }
  const problem =
    recordFileProblem(file.name, file.size) ??
    (await sendChecked(input, file).catch(() => INTERRUPTED));
  if (problem) await uploadScan.refused(file.name, problem);
  else await uploadScan.clean(file.name);
  return problem;
}

async function sendChecked(input: Input, file: File): Promise<string | null> {
  const extension = recordFileExtension(file.name);
  if (!extension) return INTERRUPTED;
  uploadScan.uploading(file.name);
  const ticket = await startStaffUploadAction({
    employeeId: input.employeeId,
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
  if (sent.error) return INTERRUPTED;
  uploadScan.scanning(file.name);
  const saved = await saveStaffDocumentAction({
    ...input,
    file: { path: ticket.data.path, fileName: file.name },
  });
  return saved.ok ? null : saved.error.message;
}
