import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { BrandMark } from '@/components/brand/brand-mark';
import { Card, CardContent } from '@/components/ui/card';
import { frontDoorPath } from '@/lib/tenant/brand';
import { SignInForm } from '@/modules/auth/components/sign-in-form';
import { findFrontDoor } from '@/modules/settings/public';
import { getTenantContext } from '@/server/context';

export async function generateMetadata({ params }: PageProps<'/w/[slug]'>): Promise<Metadata> {
  const door = await findFrontDoor((await params).slug);
  return { title: door ? `Sign in · ${door.name}` : 'Sign in' };
}

export default async function FrontDoorPage({ params }: PageProps<'/w/[slug]'>) {
  const { slug } = await params;
  const door = await findFrontDoor(slug);
  // Already in this business: straight to work. Signed in elsewhere: the form lets them switch.
  const ctx = await getTenantContext();
  if (door && ctx?.tenant.slug === door.slug) redirect('/dashboard');

  return (
    <Card className="w-full max-w-sm">
      <CardContent className="flex flex-col gap-6 py-8">
        <div className="flex flex-col items-center gap-3 text-center">
          {door ? (
            <BrandMark
              name={door.name}
              slug={door.slug}
              logoVersion={door.logoVersion}
              color={door.color}
              className="size-14 text-2xl"
            />
          ) : (
            <BrandMark
              name="Meroidea"
              slug=""
              logoVersion={null}
              color={null}
              className="size-10 text-lg"
            />
          )}
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold">
              {door ? `Sign in to ${door.name}` : 'Sign in'}
            </h1>
            <p className="text-sm text-muted-foreground">
              {door
                ? 'Use the login your workspace admin gave you.'
                : 'Welcome back to your workspace.'}
            </p>
          </div>
        </div>
        <SignInForm workspace={door?.slug} />
        <p className="text-center text-sm text-muted-foreground">
          <Link
            href={door ? `${frontDoorPath(door.slug)}/forgot-password` : '/forgot-password'}
            className="text-primary underline-offset-4 hover:underline"
          >
            Forgot your password?
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
