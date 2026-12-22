import { describe, expect, it } from 'vitest';

import { signupExposure } from '@/modules/platform/auth-settings';

// ADR-121: the platform console reads the auth server's public settings and warns while
// strangers can make logins there. Anything it cannot read must never count as closed.
describe('sign-up exposure on the auth server', () => {
  it('is closed when the auth server refuses sign-up', () => {
    expect(signupExposure({ disable_signup: true, mailer_autoconfirm: true })).toBe('closed');
    expect(signupExposure({ disable_signup: true })).toBe('closed');
  });

  it('is the critical case when sign-up is open and addresses need no confirming', () => {
    expect(signupExposure({ disable_signup: false, mailer_autoconfirm: true })).toBe(
      'open_unconfirmed',
    );
  });

  it('is open but confirmed when new addresses must be confirmed first', () => {
    expect(signupExposure({ disable_signup: false, mailer_autoconfirm: false })).toBe(
      'open_confirmed',
    );
  });

  it('assumes the worse case when auto-confirm is not reported', () => {
    expect(signupExposure({ disable_signup: false })).toBe('open_unconfirmed');
  });

  it('is unknown, never closed, for anything it cannot read', () => {
    for (const settings of [null, undefined, 'closed', {}, { disable_signup: 'true' }, []]) {
      expect(signupExposure(settings)).toBe('unknown');
    }
  });

  it('ignores the auth server’s other settings', () => {
    expect(
      signupExposure({ disable_signup: true, external: { email: true }, saml_enabled: false }),
    ).toBe('closed');
  });
});
