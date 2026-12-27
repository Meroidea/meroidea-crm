import type { ReactNode } from 'react';

import { AnalyticsTabs } from '@/modules/website-analytics/components/analytics-tabs';
import { requirePlatformAdmin } from '@/server/platform';

export default async function PlatformAnalyticsLayout({ children }: { children: ReactNode }) {
  await requirePlatformAdmin();
  return (
    <div className="flex flex-col gap-5">
      <AnalyticsTabs />
      {children}
    </div>
  );
}
