import { ChartLine } from 'lucide-react';
import type { Metadata } from 'next';

import { RangePicker } from '@/components/charts/range-picker';
import { StatTile } from '@/components/charts/stat-tile';
import { TrendLine } from '@/components/charts/trend-line';
import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { StackedTable } from '@/components/data/stacked-table';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { buildSeries, resolveRange } from '@/lib/analytics-range';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { BarList } from '@/modules/reports/components/charts';
import { channelLabel } from '@/modules/website-analytics/classify';
import { getWebsiteAnalytics, PLATFORM_TIMEZONE } from '@/modules/website-analytics/queries';
import { requirePlatformAdmin } from '@/server/platform';

export const metadata: Metadata = { title: 'Website analytics' };

const DEVICES: Record<string, string> = {
  phone: 'Phones',
  tablet: 'Tablets',
  computer: 'Computers',
};
const regions = new Intl.DisplayNames('en-AU', { type: 'region' });
const count = (value: number) => value.toLocaleString('en-AU');
const share = (part: number, whole: number) =>
  whole === 0
    ? '—'
    : `${((part / whole) * 100).toLocaleString('en-AU', { maximumFractionDigits: 1 })}%`;

export default async function WebsiteAnalyticsPage({
  searchParams,
}: PageProps<'/platform/analytics'>) {
  const admin = await requirePlatformAdmin();
  const { range: chosen } = await searchParams;
  const range = resolveRange(
    typeof chosen === 'string' ? chosen : undefined,
    zonedToday(PLATFORM_TIMEZONE),
  );
  const data = await getWebsiteAnalytics(admin, range);
  const { totals, previous } = data;

  const channels = new Map<string, number>();
  for (const row of data.sources) {
    const label = channelLabel(row.channel);
    channels.set(label, (channels.get(label) ?? 0) + row.visits);
  }
  const steps = [
    { label: 'Visited the website', value: totals.visits },
    { label: 'Scrolled to the contact form', value: data.steps.contactSeen },
    { label: 'Started filling it in', value: data.steps.formStarted },
    { label: 'Sent an enquiry', value: totals.enquiries },
  ];

  return (
    <>
      <PageHeader
        title="Website analytics"
        description="Who finds the public website, and how many get in touch. Counted without cookies, so these are visits, not people."
      />
      <RangePicker path="/platform/analytics" current={range.key} />

      {data.since === null ? (
        <div className="rounded-xl border bg-card">
          <EmptyState
            icon={ChartLine}
            title="No visits counted yet"
            description="Visits appear here as people open the website. Yours are left out while you are signed in."
          />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Visits"
              value={count(totals.visits)}
              current={totals.visits}
              previous={previous?.visits ?? null}
              before={range.before}
            />
            <StatTile
              label="Pages viewed"
              value={count(totals.pageViews)}
              current={totals.pageViews}
              previous={previous?.pageViews ?? null}
              before={range.before}
            />
            <StatTile
              label="Enquiries"
              value={count(totals.enquiries)}
              current={totals.enquiries}
              previous={previous?.enquiries ?? null}
              before={range.before}
            />
            <StatTile
              label="Enquiries per 100 visits"
              value={
                totals.visits === 0
                  ? '—'
                  : ((totals.enquiries / totals.visits) * 100).toLocaleString('en-AU', {
                      maximumFractionDigits: 1,
                    })
              }
              current={0}
              previous={null}
              before={range.before}
              note={
                previous && previous.visits > 0
                  ? `${((previous.enquiries / previous.visits) * 100).toLocaleString('en-AU', { maximumFractionDigits: 1 })} in ${range.before}`
                  : undefined
              }
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Visits</CardTitle>
              <CardDescription>
                {range.label}
                {previous === null &&
                  `. Counting began on ${formatCalendarDate(data.since)}, so there is no full period before to compare with yet.`}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TrendLine
                title="Visits"
                points={buildSeries(range, data.visits, data.previousVisits)}
                format={{ kind: 'count' }}
                previousLabel="The period before"
              />
            </CardContent>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>From visit to enquiry</CardTitle>
                <CardDescription>
                  How far visits get. The percentage is of all visits.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  rows={steps.map((step) => ({
                    key: step.label,
                    label: step.label,
                    value: step.value,
                    display: count(step.value),
                    hint: share(step.value, totals.visits),
                  }))}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>How they came</CardTitle>
                <CardDescription>Visits by kind of source</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  rows={[...channels.entries()]
                    .filter(([, visits]) => visits > 0)
                    .sort((a, b) => b[1] - a[1])
                    .map(([label, visits]) => ({
                      key: label,
                      label,
                      value: visits,
                      display: count(visits),
                    }))}
                />
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Sources</CardTitle>
              <CardDescription>
                The sites and links people came from. An enquiry counts for the source of the visit
                it was sent from.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.sources.length === 0 ? (
                <p className="py-4 text-sm text-muted-foreground">
                  No visits in this period. Try a longer one.
                </p>
              ) : (
                <StackedTable
                  caption="Visits and enquiries by source"
                  columns={[
                    { label: 'Source' },
                    { label: 'Kind' },
                    { label: 'Visits', numeric: true },
                    { label: 'Enquiries', numeric: true },
                  ]}
                  rows={data.sources.slice(0, 15).map((row) => ({
                    key: `${row.channel}-${row.source}`,
                    cells: [
                      row.source ?? channelLabel(row.channel),
                      channelLabel(row.channel),
                      count(row.visits),
                      count(row.enquiries),
                    ],
                  }))}
                />
              )}
            </CardContent>
          </Card>

          {data.campaigns.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Campaigns</CardTitle>
                <CardDescription>Links tagged with utm_campaign</CardDescription>
              </CardHeader>
              <CardContent>
                <StackedTable
                  caption="Visits and enquiries by campaign"
                  columns={[
                    { label: 'Campaign' },
                    { label: 'Visits', numeric: true },
                    { label: 'Enquiries', numeric: true },
                  ]}
                  rows={data.campaigns.map((row) => ({
                    key: row.campaign,
                    cells: [row.campaign, count(row.visits), count(row.enquiries)],
                  }))}
                />
              </CardContent>
            </Card>
          )}

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Devices</CardTitle>
                <CardDescription>What visitors use</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  rows={data.devices.map((row) => ({
                    key: row.device,
                    label: DEVICES[row.device] ?? row.device,
                    value: row.visits,
                    display: count(row.visits),
                    hint: share(row.visits, totals.visits),
                  }))}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Countries</CardTitle>
                <CardDescription>Where visitors are, as their network reports it</CardDescription>
              </CardHeader>
              <CardContent>
                <BarList
                  rows={data.countries.map((row) => ({
                    key: row.country ?? 'unknown',
                    label: row.country ? (regions.of(row.country) ?? row.country) : 'Unknown',
                    value: row.visits,
                    display: count(row.visits),
                  }))}
                />
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </>
  );
}
