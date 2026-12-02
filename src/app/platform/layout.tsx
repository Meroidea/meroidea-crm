import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { MeroideaLogo } from '@/components/brand/meroidea-logo';
import { DotBackground } from '@/components/layout/dot-background';
import { requirePlatformAdmin } from '@/server/platform';

export const metadata: Metadata = {
  title: { default: 'Platform', template: '%s · Meroidea platform' },
};

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const admin = await requirePlatformAdmin();
  return (
    <div className="relative isolate min-h-svh">
      <DotBackground />
      <header className="flex h-14 items-center gap-4 border-b bg-card px-4 sm:px-8">
        <Link href="/platform" className="flex items-center gap-2.5 rounded-md">
          <MeroideaLogo height={26} className="max-sm:hidden" />
          <MeroideaLogo variant="mark" height={22} label="Meroidea" className="sm:hidden" />
          <span className="rounded-full border px-2 py-0.5 text-xs font-medium text-muted-foreground">
            Platform
          </span>
        </Link>
        <Link
          href="/platform/enquiries"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Enquiries
        </Link>
        <Link
          href="/platform/agreement"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Service agreement
        </Link>
        <span className="ml-auto hidden text-sm text-muted-foreground sm:inline">
          {admin.email}
        </span>
        <Link href="/dashboard" className="text-sm text-primary underline-offset-4 hover:underline">
          My workspace
        </Link>
      </header>
      <main className="mx-auto w-full max-w-5xl p-4 sm:p-8">{children}</main>
    </div>
  );
}
