import Link from 'next/link';

import { MeroideaLogo } from '@/components/brand/meroidea-logo';
import { BackLink } from '@/components/layout/back-link';
import { DotBackground } from '@/components/layout/dot-background';
import { PageLoader } from '@/components/motion/page-loader';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-svh flex-col items-center justify-center gap-6 px-4 py-12">
      <DotBackground />
      {/* Signing in is the slow step here, so the skeleton is of the workspace that follows. */}
      <PageLoader shape="dashboard" />
      {/* Back to the page the person came from, or to the home page from an email link. */}
      <BackLink fallback="/" className="absolute top-4 left-4 sm:top-6 sm:left-6" />
      <Link href="/" className="flex">
        <MeroideaLogo height={56} layout="stacked" motion="ambient" />
      </Link>
      {children}
    </div>
  );
}
