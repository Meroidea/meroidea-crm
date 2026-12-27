import { Building2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { RangePicker } from '@/components/charts/range-picker';
import { StatTile } from '@/components/charts/stat-tile';
import { TrendLine } from '@/components/charts/trend-line';
import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { StackedTable } from '@/components/data/stacked-table';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { buildSeries, resolveRange, sumDays } from '@/lib/analytics-range';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { getPlatformUsage, QUIET_AFTER_DAYS, type UsageState } from '@/modules/platform/usage';
import { PLATFORM_TIMEZONE } from '@/modules/website-analytics/queries';
import { requirePlatformAdmin } from '@/server/platform';

export const metadata: Metadata = { title: 'Business usage' };

const STATES: Record<
  UsageState,
  { label: string; variant: 'destructive' | 'secondary' | 'outline' }
> = {
  never: { label: 'Not started', variant: 'secondary' },
  quiet: { label: 'Gone quiet', variant: 'destructive' },
  active: { label: 'Active', variant: 'outline' },
};
const count = (value: number) => value.toLocaleString('en-AU');

export default async function BusinessUsagePage({
  searchParams,
}: PageProps<'/platform/analytics/businesses'>) {
  const admin = await requirePlatformAdmin();
  const { range: chosen } = await searchParams;
  const range = resolveRange(
    typeof chosen === 'string' ? chosen : undefined,
    zonedToday(PLATFORM_TIMEZONE),
  );
  const usage = await getPlatformUsage(admin, range);
  const changes = sumDays(usage.changes);
  const previousChanges = sumDays(usage.previousChanges);

  return (
    <>
      <PageHeader
        title="Business usage"
        description="Which open businesses are using Meroidea, counted from the changes their people record. Numbers only: no names, and nothing about what was changed."
      />
      <RangePicker path="/platform/analytics/businesses" current={range.key} />

      {usage.businesses.length === 0 ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={Building2}
            title="No open businesses yet"
            description="Onboard a business and its use appears here once its admin starts work."
          />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile
              label="Active businesses"
              value={`${count(usage.activeBusinesses)} of ${count(usage.businesses.length)}`}
              current={usage.activeBusinesses}
              previous={usage.previousActiveBusinesses}
              before={range.before}
            />
            <StatTile
              label="Active people"
              value={count(usage.activePeople)}
              current={usage.activePeople}
              previous={usage.previousActivePeople}
              before={range.before}
            />
            <StatTile
              label="Changes recorded"
              value={count(changes)}
              current={changes}
              previous={previousChanges}
              before={range.before}
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Changes recorded</CardTitle>
              <CardDescription>
                Records added, changed or removed, across every open business. An automation counts
                as the person it runs as. People who only look at records are not counted.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TrendLine
                title="Changes recorded"
                points={buildSeries(
                  range,
                  usage.changes,
                  previousChanges > 0 ? usage.previousChanges : null,
                )}
                format={{ kind: 'count' }}
                previousLabel="The period before"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Businesses</CardTitle>
              <CardDescription>
                Those that may need a call come first. Gone quiet means nothing recorded for{' '}
                {QUIET_AFTER_DAYS} days or more.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <StackedTable
                caption="Use by business"
                columns={[
                  { label: 'Business' },
                  { label: 'Now' },
                  { label: 'Last active' },
                  { label: 'Active people', numeric: true },
                  { label: 'Changes', numeric: true },
                  { label: 'Before', numeric: true },
                ]}
                rows={usage.businesses.map((business) => ({
                  key: business.id,
                  cells: [
                    <Link
                      key="name"
                      href={`/platform/${business.id}`}
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {business.name}
                    </Link>,
                    <Badge key="state" variant={STATES[business.state].variant}>
                      {STATES[business.state].label}
                    </Badge>,
                    formatCalendarDate(business.lastActive),
                    count(business.activePeople),
                    count(business.changes),
                    count(business.previousChanges),
                  ],
                }))}
              />
            </CardContent>
          </Card>

          {usage.features.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Features switched on but not used</CardTitle>
                <CardDescription>
                  The least used first. The inbox channels, Pipeline and Productivity are left out,
                  because the changes recorded don&rsquo;t show whether they are used.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <StackedTable
                  caption="Businesses using each feature"
                  columns={[
                    { label: 'Feature' },
                    { label: 'Switched on', numeric: true },
                    { label: 'Used', numeric: true },
                    { label: 'Not used', numeric: true },
                  ]}
                  rows={usage.features.map((feature) => ({
                    key: feature.key,
                    cells: [
                      feature.label,
                      count(feature.on),
                      count(feature.used),
                      count(feature.on - feature.used),
                    ],
                  }))}
                />
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  );
}
