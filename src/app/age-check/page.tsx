import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { MeroideaLogo } from '@/components/brand/meroidea-logo';
import { DotBackground } from '@/components/layout/dot-background';
import { SignOutButton } from '@/components/layout/sign-out-button';
import { DateOfBirthForm } from '@/modules/age/components/date-of-birth-form';
import { getTenantContext, workspaceClosedReason } from '@/server/context';

export const metadata: Metadata = { title: 'Date of birth' };

/**
 * Where everyone gives their date of birth once, and where someone too young for the business
 * stops (ADR-131). The question never says which age is needed, so nobody is told what to type.
 */
export default async function AgeCheckPage() {
  const ctx = await getTenantContext();
  const reason = ctx ? workspaceClosedReason(ctx) : null;
  // Signed out, already old enough, or closed for another reason: the dashboard sorts it out.
  if (!ctx || (reason !== 'under_age' && reason !== 'date_of_birth_needed')) redirect('/dashboard');
  const refused = reason === 'under_age';

  return (
    <div className="relative isolate flex min-h-svh flex-col items-center justify-center gap-6 p-6">
      <DotBackground />
      <MeroideaLogo height={56} layout="stacked" motion="ambient" />
      <div className="flex w-full max-w-md flex-col gap-6 rounded-xl border bg-card p-8">
        <div className="text-center">
          <h1 className="text-xl font-semibold">
            {refused ? 'You can’t use this workspace yet' : 'What is your date of birth?'}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {refused
              ? `You are not old enough to use ${ctx.tenant.name}’s workspace on Meroidea. If a date of birth is wrong, ask your workspace admin or contact Meroidea to have it corrected.`
              : 'We ask everyone once, to check they are old enough to use Meroidea. Your colleagues can’t see it here. Enter it carefully: you can’t change it yourself.'}
          </p>
        </div>
        {!refused && <DateOfBirthForm />}
        <div className="text-center">
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
