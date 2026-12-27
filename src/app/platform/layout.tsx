import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { MeroideaLogo, MeroideaMark } from '@/components/brand/meroidea-logo';
import { DotBackground } from '@/components/layout/dot-background';
import { PageLoader } from '@/components/motion/page-loader';
import { requirePlatformAdmin } from '@/server/platform';

export const metadata: Metadata = {
  title: { default: 'Platform', template: '%s | Meroidea platform' },
};

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  const admin = await requirePlatformAdmin();
  return (
    <div className="relative isolate min-h-svh">
      <DotBackground />
      <header className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 border-b bg-card px-4 py-2 sm:px-8">
        <Link href="/platform" className="flex shrink-0 items-center">
          <MeroideaLogo height={22} label="Meroidea platform" className="hidden sm:inline-flex" />
          <MeroideaMark height={22} motion="once" className="sm:hidden" />
          <span className="sr-only sm:hidden">Meroidea platform</span>
        </Link>
        <Link
          href="/platform/enquiries"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Enquiries
        </Link>
        <Link
          href="/platform/analytics"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Analytics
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
      <main className="relative mx-auto w-full max-w-5xl p-4 sm:p-8">
        <PageLoader shape="workspace" />
        {children}
      </main>
    </div>
  );
}
