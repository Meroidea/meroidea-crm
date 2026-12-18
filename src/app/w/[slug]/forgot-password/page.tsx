import type { Metadata } from 'next';

import { BrandMark } from '@/components/brand/brand-mark';
import { Card, CardContent } from '@/components/ui/card';
import { ForgotPasswordForm } from '@/modules/access/components/password-forms';
import { findFrontDoor } from '@/modules/settings/public';

export const metadata: Metadata = { title: 'Forgot password' };

export default async function FrontDoorForgotPasswordPage({
  params,
}: PageProps<'/w/[slug]/forgot-password'>) {
  const door = await findFrontDoor((await params).slug);
  return (
    <Card className="w-full max-w-sm">
      <CardContent className="flex flex-col gap-6 py-8">
        <div className="flex flex-col items-center gap-3 text-center">
          {door && (
            <BrandMark
              name={door.name}
              slug={door.slug}
              logoVersion={door.logoVersion}
              color={door.color}
              className="size-12 text-xl"
            />
          )}
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold">Forgot your password?</h1>
            <p className="text-sm text-muted-foreground">
              Enter your email and we’ll send a link to choose a new one.
            </p>
          </div>
        </div>
        <ForgotPasswordForm workspace={door?.slug} />
      </CardContent>
    </Card>
  );
}
