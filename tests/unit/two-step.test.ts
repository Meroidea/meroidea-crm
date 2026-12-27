import { describe, expect, it } from 'vitest';

import { isBuiltOnce, scriptPolicy } from '@/lib/script-policy';
import { twoStepNeed } from '@/lib/two-step';
import { twoStepCodeSchema } from '@/modules/auth/schemas';

import { totp } from '../support/totp';

const token = (aal?: string) =>
  `h.${Buffer.from(JSON.stringify(aal ? { aal } : {})).toString('base64url')}.s`;
const app = [{ status: 'verified' }];

describe('what a session still owes (ADR-144)', () => {
  it('asks for a code until this session has given one', () => {
    expect(twoStepNeed({ token: token('aal1'), factors: app, required: false })).toBe('code');
    expect(twoStepNeed({ token: token('aal2'), factors: app, required: true })).toBeNull();
  });

  it('makes a platform owner set it up, and nobody else', () => {
    expect(twoStepNeed({ token: token('aal1'), factors: [], required: true })).toBe('setup');
    expect(twoStepNeed({ token: token('aal1'), factors: [], required: false })).toBeNull();
    // A setup that was never finished counts for nothing.
    const half = [{ status: 'unverified' }];
    expect(twoStepNeed({ token: token('aal1'), factors: half, required: true })).toBe('setup');
  });

  it('treats a token it cannot read as the password alone', () => {
    for (const bad of ['', 'x', 'a.b.c', token()]) {
      expect(twoStepNeed({ token: bad, factors: app, required: false })).toBe('code');
    }
  });

  it('takes the digits however an app shows them', () => {
    expect(twoStepCodeSchema.parse({ code: '123 456' }).code).toBe('123456');
    expect(twoStepCodeSchema.safeParse({ code: '12345' }).success).toBe(false);
  });

  it('matches the published example the test helper is built on (RFC 6238)', () => {
    expect(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
  });
});

describe('which scripts a page may run', () => {
  it('allows only numbered scripts on pages made for their reader', () => {
    const policy = scriptPolicy('abc', false);
    expect(policy).toContain("'nonce-abc'");
    expect(policy).not.toMatch(/unsafe-(inline|eval)/);
    for (const path of ['/dashboard', '/login', '/platform', '/portal/t']) {
      expect(isBuiltOnce(path)).toBe(false);
    }
    expect(isBuiltOnce('/')).toBe(true);
    expect(isBuiltOnce('/privacy/')).toBe(true);
  });
});
