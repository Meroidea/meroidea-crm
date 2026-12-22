import type { Metadata } from 'next';

import { MeroideaLogo } from '@/components/brand/meroidea-logo';
import { DotBackground } from '@/components/layout/dot-background';
import { SignOutButton } from '@/components/layout/sign-out-button';

export const metadata: Metadata = { title: 'Workspace suspended' };

export default function SuspendedPage() {
  return (
    <div className="relative isolate flex min-h-svh flex-col items-center justify-center gap-6 p-6">
      <DotBackground />
      <MeroideaLogo height={56} layout="stacked" motion="ambient" />
      <div className="max-w-md rounded-xl border bg-card p-8 text-center">
        <h1 className="text-xl font-semibold">This workspace is suspended</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your records are safe, but nobody can sign in to this workspace for now. Please contact
          Meroidea to have it reactivated.
        </p>
        <div className="mt-6">
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
