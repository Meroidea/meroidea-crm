import { describe, expect, it } from 'vitest';

import {
  checklistProgress,
  displayFileName,
  expiryState,
  matchesRecordFile,
  recordFileExtension,
} from '@/modules/documents/formats';
import { decideRequirementSchema } from '@/modules/documents/schemas';

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === 'string' ? [...value].map((char) => char.charCodeAt(0)) : [value],
    ),
  );

describe('record file formats', () => {
  it('accepts the allowed extensions in any case and refuses the rest', () => {
    expect(recordFileExtension('Passport.PDF')).toBe('pdf');
    expect(recordFileExtension('photo.heic')).toBe('heic');
    expect(recordFileExtension('letter.docx')).toBe('docx');
    expect(recordFileExtension('sheet.xlsx')).toBeNull();
    expect(recordFileExtension('run.exe')).toBeNull();
    expect(recordFileExtension('no-extension')).toBeNull();
  });

  it('matches each format by its leading bytes', () => {
    expect(matchesRecordFile('pdf', bytes('%PDF-1.7'))).toBe(true);
    expect(matchesRecordFile('jpg', bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(matchesRecordFile('png', bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe(true);
    expect(matchesRecordFile('webp', bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe(true);
    expect(matchesRecordFile('heic', bytes(0, 0, 0, 24, 'ftyp', 'heic'))).toBe(true);
    expect(matchesRecordFile('docx', bytes(0x50, 0x4b, 0x03, 0x04))).toBe(true);
  });

  it('refuses a file that is not what its name says', () => {
    expect(matchesRecordFile('pdf', bytes('<html>'))).toBe(false);
    expect(matchesRecordFile('png', bytes(0xff, 0xd8, 0xff))).toBe(false);
    expect(matchesRecordFile('heic', bytes(0, 0, 0, 24, 'ftyp', 'isom'))).toBe(false);
    expect(matchesRecordFile('webp', bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBe(false);
    expect(matchesRecordFile('docx', bytes('MZ'))).toBe(false);
  });

  it('keeps a long name within the database limit without losing its extension', () => {
    const name = displayFileName(`${'a'.repeat(400)}.pdf`);
    expect(name).toHaveLength(255);
    expect(name.endsWith('.pdf')).toBe(true);
    expect(displayFileName('  scan\u0007.pdf ')).toBe('scan.pdf');
  });
});

describe('expiry', () => {
  it('flags expired and soon-to-expire documents by calendar date', () => {
    expect(expiryState(null, '2026-12-09')).toEqual({ kind: 'none' });
    expect(expiryState('2026-12-08', '2026-12-09')).toEqual({ kind: 'expired' });
    expect(expiryState('2026-12-09', '2026-12-09')).toEqual({ kind: 'soon', days: 0 });
    expect(expiryState('2027-02-07', '2026-12-09')).toEqual({ kind: 'soon', days: 60 });
    expect(expiryState('2027-02-08', '2026-12-09')).toEqual({ kind: 'none' });
  });
});

describe('checklist progress', () => {
  it('counts verified and waived as done', () => {
    expect(checklistProgress(['verified', 'waived', 'received', 'pending', 'rejected'])).toEqual({
      done: 2,
      total: 5,
    });
  });
});

describe('decisions', () => {
  it('needs a reason to reject', () => {
    const base = { id: '00000000-0000-4000-8000-000000000000', viaOpportunityId: null };
    expect(decideRequirementSchema.safeParse({ ...base, status: 'rejected' }).success).toBe(false);
    expect(
      decideRequirementSchema.safeParse({ ...base, status: 'rejected', reason: 'Blurry' }).success,
    ).toBe(true);
    expect(decideRequirementSchema.safeParse({ ...base, status: 'verified' }).success).toBe(true);
  });
});
