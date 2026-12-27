import type { ReactNode } from 'react';

import { DotBackground } from '@/components/layout/dot-background';
import { SiteFooter } from '@/components/marketing/site-footer';
import { SiteHeader } from '@/components/marketing/site-header';
import { PageLoader } from '@/components/motion/page-loader';
import { VisitCounter } from '@/modules/website-analytics/components/visit-counter';

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-svh flex-col">
      <VisitCounter />
      <DotBackground />
      <SiteHeader />
      <div className="relative flex-1">
        <PageLoader shape="website" />
        {children}
      </div>
      <SiteFooter />
    </div>
  );
}
