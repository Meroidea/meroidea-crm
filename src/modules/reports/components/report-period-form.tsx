import { Play } from 'lucide-react';
import Link from 'next/link';

import { NativeSelect } from '@/components/forms/native-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

import { reportHref, type ReportDefinition } from '../catalog';
import { periodPresets, periodQuery, type ReportQuery, type ResolvedPeriod } from '../periods';

/**
 * Choosing what a report covers (ADR-120). An ordinary form that asks for the report's own
 * address with `run=1`: the page then generates it, so a report can be bookmarked and re-run,
 * and nothing is generated (or logged) until the person asks.
 */

export function ReportPeriodForm({
  report,
  period,
  options,
  compare,
  today,
  fyStartMonth,
}: {
  report: ReportDefinition;
  period: ResolvedPeriod;
  options: { by?: string; basis?: string };
  compare: boolean;
  today: string;
  fyStartMonth: number;
}) {
  const presets = periodPresets(report.period, today, fyStartMonth);
  const current = periodQuery(period);
  const isCurrent = (query: Partial<ReportQuery>) =>
    Object.entries(query).every(([name, value]) => current[name] === String(value));

  return (
    <form
      method="get"
      action={`/reports/${report.key}`}
      className="no-print flex flex-col gap-4 rounded-xl border bg-card p-4"
    >
      <input type="hidden" name="run" value="1" />
      {presets.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Quick choices</span>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <Link
                key={preset.key}
                // Generating a report is logged: never fetch one before the person clicks.
                prefetch={false}
                href={reportHref(report.key, {
                  ...preset.query,
                  ...options,
                  ...(compare ? { compare: '1' } : {}),
                  run: '1',
                })}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm',
                  isCurrent(preset.query)
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-muted',
                )}
              >
                {preset.label}
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        {period.kind === 'range' && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="report-from">From</Label>
              <Input
                id="report-from"
                type="date"
                name="from"
                defaultValue={period.from}
                required
                className="w-44"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="report-to">To</Label>
              <Input
                id="report-to"
                type="date"
                name="to"
                defaultValue={period.to}
                required
                className="w-44"
              />
            </div>
          </>
        )}
        {period.kind === 'as_at' && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-as-at">As at</Label>
            <Input
              id="report-as-at"
              type="date"
              name="asAt"
              defaultValue={period.asAt}
              required
              className="w-44"
            />
          </div>
        )}
        {(period.kind === 'tax_year' || period.kind === 'fbt_year') && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-year">
              {period.kind === 'tax_year' ? 'Financial year' : 'FBT year'}
            </Label>
            <NativeSelect
              id="report-year"
              name="year"
              defaultValue={String(period.year)}
              className="w-auto"
            >
              {presets.map((preset) => (
                <option key={preset.key} value={String(preset.query.year)}>
                  {preset.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        {period.kind === 'snapshot' && (
          <p className="text-sm text-muted-foreground">
            This report shows things as they stand today.
          </p>
        )}

        {(report.options ?? []).map((option) => (
          <div key={option.key} className="flex flex-col gap-1.5">
            <Label htmlFor={`report-${option.key}`}>{option.label}</Label>
            <NativeSelect
              id={`report-${option.key}`}
              name={option.key}
              defaultValue={options[option.key] ?? ''}
              className="w-auto"
            >
              <option value="">Default</option>
              {option.choices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        ))}

        {period.kind !== 'snapshot' && (
          <label className="flex h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="compare"
              value="1"
              defaultChecked={compare}
              className="size-4 accent-primary"
            />
            Compare with the previous cycle
          </label>
        )}

        <Button type="submit">
          <Play aria-hidden />
          Generate report
        </Button>
      </div>
    </form>
  );
}
