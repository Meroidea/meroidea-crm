import { Notice } from '@/components/ui/notice';
import type { SignupExposure } from '@/modules/platform/auth-settings';

const STEPS =
  'In the Supabase dashboard, open Authentication → Sign In / Providers and switch off “Allow new users to sign up”. Logins made from this console, staff invites and hires keep working (ADR-123).';

/** Shown to platform owners while strangers can make logins on the auth server (ADR-123). */
export function SignupExposureNotice({ exposure }: { exposure: SignupExposure }) {
  if (exposure === 'closed') return null;

  if (exposure === 'unknown') {
    return (
      <Notice tone="info">
        Could not check whether sign-up is switched off on the auth server. It is checked again each
        time this page opens.
      </Notice>
    );
  }

  const critical = exposure === 'open_unconfirmed';
  return (
    <Notice
      tone={critical ? 'error' : 'warning'}
      role="alert"
      title={<h2>Sign-up is open on the auth server</h2>}
    >
      <p>
        {critical
          ? 'Anyone can make a working login for any email address, without confirming it. If a platform owner’s address has no login yet, whoever registers it first can open this console.'
          : 'Anyone can register an email address they control. They cannot sign in as someone else, but a business cannot add a person whose address a stranger has already taken.'}
      </p>
      <p className="mt-2">{STEPS}</p>
    </Notice>
  );
}
