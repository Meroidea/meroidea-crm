import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { SignOutButton } from '@/components/layout/sign-out-button';
import { Card, CardContent } from '@/components/ui/card';
import { TwoStepCode, TwoStepSetup } from '@/modules/auth/components/two-step';
import { getSignedIn } from '@/server/session';

export const metadata: Metadata = { title: 'Two-step sign-in' };

/** Between the password and the workspace, for anyone who still owes their second step. */
export default async function TwoStepPage({ searchParams }: PageProps<'/two-step'>) {
  // One of two fixed places, never an address taken from the link.
  const next = (await searchParams).next === 'password' ? '/set-password' : '/dashboard';
  const signedIn = await getSignedIn();
  if (!signedIn) redirect('/login');
  if (!signedIn.needs) redirect(next);
  const isSetup = signedIn.needs === 'setup';

  return (
    <Card className="w-full max-w-sm">
      <CardContent className="flex flex-col gap-6 py-8">
        <div className="space-y-1.5 text-center">
          <h1 className="text-xl font-semibold">
            {isSetup ? 'Protect your login' : 'Enter your code'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isSetup
              ? 'Your login opens every business, so it needs your phone as well as your password.'
              : 'Open the authenticator app on your phone and type the code for Meroidea.'}
          </p>
        </div>
        {isSetup ? <TwoStepSetup next={next} /> : <TwoStepCode next={next} />}
        <div className="flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
          {!isSetup && <p>Lost your phone? Ask your workspace admin to reset it.</p>}
          <SignOutButton />
        </div>
      </CardContent>
    </Card>
  );
}
