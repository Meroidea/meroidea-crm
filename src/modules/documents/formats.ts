import { daysBetweenDates } from '@/lib/dates';

/**
 * The files a record's checklist accepts (.claude/rules/security.md, Files): PDF, JPEG, PNG,
 * WebP, HEIC and Word, up to 15 MB. Pure; shared by the browser and the server.
 */

export const RECORD_FILE_FORMATS = {
  pdf: { label: 'PDF', mimeType: 'application/pdf' },
  jpg: { label: 'JPEG image', mimeType: 'image/jpeg' },
  jpeg: { label: 'JPEG image', mimeType: 'image/jpeg' },
  png: { label: 'PNG image', mimeType: 'image/png' },
  webp: { label: 'WebP image', mimeType: 'image/webp' },
  heic: { label: 'HEIC photo', mimeType: 'image/heic' },
  docx: {
    label: 'Word document',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
} as const;

export type RecordFileExtension = keyof typeof RECORD_FILE_FORMATS;

export const RECORD_FILE_ACCEPT = Object.keys(RECORD_FILE_FORMATS)
  .map((extension) => `.${extension}`)
  .join(',');

/** 15 MB, the platform's upload limit; the database refuses anything larger as well. */
export const MAX_RECORD_FILE_BYTES = 15 * 1024 * 1024;

export function recordFileExtension(fileName: string): RecordFileExtension | null {
  const match = /\.([A-Za-z0-9]+)$/.exec(fileName.trim());
  const extension = match?.[1]?.toLowerCase();
  return extension && extension in RECORD_FILE_FORMATS ? (extension as RecordFileExtension) : null;
}

/** A reason the browser can give before sending anything; the server checks again. */
export function recordFileProblem(fileName: string, sizeBytes: number): string | null {
  if (!recordFileExtension(fileName)) {
    return 'Use a PDF, a photo (JPEG, PNG, WebP or HEIC) or a Word document.';
  }
  if (sizeBytes === 0) return 'That file is empty.';
  if (sizeBytes > MAX_RECORD_FILE_BYTES) return 'Files can be up to 15 MB.';
  return null;
}

/** The name shown for a file: its own, trimmed to what the database keeps. */
export function displayFileName(fileName: string): string {
  const trimmed = fileName.trim().replace(/[\u0000-\u001f\u007f]/g, '');
  if (trimmed.length <= 255) return trimmed;
  const extension = recordFileExtension(trimmed);
  const suffix = extension ? `.${extension}` : '';
  return `${trimmed.slice(0, 255 - suffix.length)}${suffix}`;
}

/**
 * Whether the first bytes are what the extension claims. A renamed executable, or a web page
 * saved as ".pdf", fails this, and the server deletes it from storage.
 */
export function matchesRecordFile(extension: RecordFileExtension, head: Uint8Array): boolean {
  const at = (offset: number, ...bytes: number[]) =>
    bytes.every((byte, index) => head[offset + index] === byte);
  const ascii = (offset: number, text: string) =>
    at(offset, ...[...text].map((char) => char.charCodeAt(0)));
  switch (extension) {
    case 'pdf':
      return ascii(0, '%PDF-');
    case 'jpg':
    case 'jpeg':
      return at(0, 0xff, 0xd8, 0xff);
    case 'png':
      return at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'heic':
      // An ISO media file whose major brand is one of the HEIF image brands.
      return (
        ascii(4, 'ftyp') &&
        ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].some((brand) => ascii(8, brand))
      );
    case 'docx':
      return at(0, 0x50, 0x4b, 0x03, 0x04);
  }
}

export type DocumentStatus = 'pending' | 'received' | 'verified' | 'rejected' | 'waived';

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  pending: 'Pending',
  received: 'Received',
  verified: 'Verified',
  rejected: 'Rejected',
  waived: 'Waived',
};

/** Expiry is flagged this many days ahead, as the expiry notice will be (docs/database.md). */
export const EXPIRY_WARNING_DAYS = 60;

export type ExpiryState = { kind: 'none' } | { kind: 'expired' } | { kind: 'soon'; days: number };

/** Compares calendar dates (YYYY-MM-DD) in the business's own timezone, never instants. */
export function expiryState(expiresOn: string | null, today: string): ExpiryState {
  if (!expiresOn) return { kind: 'none' };
  const days = daysBetweenDates(today, expiresOn);
  if (days < 0) return { kind: 'expired' };
  if (days <= EXPIRY_WARNING_DAYS) return { kind: 'soon', days };
  return { kind: 'none' };
}

/** Counts for a checklist's summary line: done means verified or waived. */
export function checklistProgress(statuses: DocumentStatus[]): { done: number; total: number } {
  return {
    done: statuses.filter((status) => status === 'verified' || status === 'waived').length,
    total: statuses.length,
  };
}
