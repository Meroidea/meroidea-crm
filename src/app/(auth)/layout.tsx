import Link from 'next/link';

import { MeroideaLogo } from '@/components/brand/meroidea-logo';
import { BackLink } from '@/components/layout/back-link';
import { DotBackground } from '@/components/layout/dot-background';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-svh flex-col items-center justify-center gap-6 px-4 py-12">
      <DotBackground />
      {/* Back to the page the person came from, or to the home page from an email link. */}
      <BackLink fallback="/" className="absolute top-4 left-4 sm:top-6 sm:left-6" />
      {/* The full logo, as drawn, over a faint graph-paper disc echoing the original artwork. */}
      <Link href="/" className="brand-grid-halo rounded-md">
        <MeroideaLogo variant="stacked" height={92} preload />
      </Link>
      {children}
    </div>
  );
}
