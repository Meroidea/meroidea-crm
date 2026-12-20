import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { TradingHoursForm } from '@/modules/trading-hours/components/trading-hours-editor';
import { getTradingHours } from '@/modules/trading-hours/queries';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('hours');
export const metadata: Metadata = { title: SECTION.title };

export default async function OpeningHoursPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const days = await getTradingHours(ctx);

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="When you are open and how many staff you need on. MeroAI builds rosters to cover these hours, so it never has to ask when your day starts or ends."
      />
      <Card>
        <CardContent className="pt-6">
          <TradingHoursForm days={days} />
        </CardContent>
      </Card>
    </>
  );
}
