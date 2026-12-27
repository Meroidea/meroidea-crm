import { ChartLine } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { RangePicker } from '@/components/charts/range-picker';
import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { resolveRange } from '@/lib/analytics-range';
import { zonedToday } from '@/lib/dates';
import { InsightSection } from '@/modules/insights/components/insight-section';
import { getInsights } from '@/modules/insights/queries';
import { hasPermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Analytics' };

/** Insight → Analytics (ADR-149): the same people as the report library, each at their own scope. */
export default async function AnalyticsPage({ searchParams }: PageProps<'/analytics'>) {
  const ctx = await requireTenantContext();
  if (!hasPermission(ctx, 'reports.library')) notFound();
  const { range: chosen } = await searchParams;
  const range = resolveRange(
    typeof chosen === 'string' ? chosen : undefined,
    zonedToday(ctx.tenant.timezone),
  );
  const { areas, empty } = await getInsights(ctx, range);

  return (
    <div className="flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title="Analytics"
        description="How the business is going, compared with the period before. Every period includes today so far."
      />
      <RangePicker path="/analytics" current={range.key} />
      {areas.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={ChartLine}
            title="Nothing to show for this period"
            description="Figures appear here as your team records its work. Try a longer period."
          />
        </div>
      ) : (
        areas.map((area) => <InsightSection key={area.key} area={area} range={range} />)
      )}
      {areas.length > 0 && empty.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing recorded in this period or the one before: {empty.join(', ')}.
        </p>
      )}
    </div>
  );
}
