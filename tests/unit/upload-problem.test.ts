import { describe, expect, it } from 'vitest';

import { scanFile } from '@/lib/file-scan';
import { BLOCKED_ADVICE, describeUploadProblem } from '@/lib/upload-problem';

const LAUNCH_PDF = new TextEncoder().encode(
  '%PDF-1.4\n1 0 obj <</Type /Catalog /OpenAction <</S /Launch /F (calc.exe)>>>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n',
);

describe('describeUploadProblem', () => {
  it('splits a scanner refusal into a reason and what to do', () => {
    const verdict = scanFile(LAUNCH_PDF, 'pdf');
    expect(verdict.safe).toBe(false);
    if (verdict.safe) return;
    expect(describeUploadProblem(verdict.message)).toEqual({
      blocked: true,
      reason: 'It can open programs, other files or send data when opened.',
      advice: BLOCKED_ADVICE,
    });
  });

  it('passes any other refusal through as the reason', () => {
    expect(describeUploadProblem('Files can be up to 15 MB.')).toEqual({
      blocked: false,
      reason: 'Files can be up to 15 MB.',
      advice: null,
    });
  });
});
