import Link from 'next/link';

import { StatTile } from '@/components/charts/stat-tile';
import { TrendLine } from '@/components/charts/trend-line';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { buildSeries, sumDays, type AnalyticsRange } from '@/lib/analytics-range';
import { formatChartValue } from '@/lib/chart-format';
import { cn } from '@/lib/utils';
import { BarList } from '@/modules/reports/components/charts';

import type { InsightArea } from '../queries';

/** One area of the business: its headline numbers, their trend, and what makes them up. */
export function InsightSection({ area, range }: { area: InsightArea; range: AnalyticsRange }) {
  const { trend, breakdown } = area;
  const parts = breakdown?.rows.filter((row) => row.value > 0) ?? [];
  return (
    <section aria-labelledby={`area-${area.key}`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div>
          <h2 id={`area-${area.key}`} className="text-lg font-semibold">
            {area.title}
          </h2>
          <p className="text-sm text-muted-foreground">{area.description}</p>
        </div>
        <Link
          href={area.href}
          className="text-sm text-primary underline-offset-4 hover:underline"
          aria-label={`See the records behind ${area.title}`}
        >
          See the records
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {area.tiles.map((tile) => (
          <StatTile
            key={tile.label}
            label={tile.label}
            value={formatChartValue(tile.value, tile.format)}
            current={tile.value}
            previous={tile.previous ?? null}
            before={range.before}
          />
        ))}
      </div>
      <div className={cn('grid gap-3', parts.length > 0 && 'lg:grid-cols-[2fr_1fr]')}>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>{trend.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <TrendLine
              title={trend.title}
              points={buildSeries(
                range,
                trend.days,
                sumDays(trend.previousDays) > 0 ? trend.previousDays : null,
              )}
              format={trend.format}
              previousLabel="The period before"
            />
          </CardContent>
        </Card>
        {breakdown && parts.length > 0 && (
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{breakdown.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <BarList
                rows={parts.map((row) => ({
                  ...row,
                  display: formatChartValue(row.value, breakdown.format),
                }))}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </section>
  );
}
