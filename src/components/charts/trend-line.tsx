'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';

import type { SeriesPoint } from '@/lib/analytics-range';
import { axisTicks, formatChartValue, type ChartFormat } from '@/lib/chart-format';

/**
 * One measure over time, with the period before as a grey line on the same axis (ADR-149). The
 * pointer or the arrow keys read out a point; the table below holds the same numbers for everyone.
 */
export function TrendLine({
  title,
  points,
  format,
  previousLabel,
}: {
  /** What is measured, for the legend, the table and screen readers. */
  title: string;
  points: SeriesPoint[];
  format: ChartFormat;
  previousLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const compared = points.some((point) => point.previous !== null);
  const ticks = axisTicks(
    Math.max(...points.map((point) => Math.max(point.value, point.previous ?? 0)), 0),
    format.kind === 'count',
  );
  const top = ticks.at(-1) ?? 1;
  const x = (index: number) => (points.length < 2 ? 50 : (index / (points.length - 1)) * 100);
  const y = (value: number) => 100 - (value / top) * 100;
  const path = (read: (point: SeriesPoint) => number) =>
    points.map((point, index) => `${x(index).toFixed(3)},${y(read(point)).toFixed(3)}`).join(' ');
  const line = path((point) => point.value);
  const chosen = active === null ? undefined : points[active];

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    setActive(Math.round(share * (points.length - 1)));
  };
  const step = (event: KeyboardEvent) => {
    const last = points.length - 1;
    const next = {
      ArrowLeft: Math.max(0, (active ?? points.length) - 1),
      ArrowRight: Math.min(last, (active ?? -1) + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setActive(next);
    } else if (event.key === 'Escape') {
      setActive(null);
    }
  };

  // A few evenly spaced dates; the readout names the rest.
  const shown = [
    ...new Set([0, 0.25, 0.5, 0.75, 1].map((share) => Math.round(share * (points.length - 1)))),
  ];

  return (
    <figure className="flex flex-col gap-3">
      {compared && (
        <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded bg-primary" /> This period
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded bg-muted-foreground/50" />{' '}
            {previousLabel}
          </span>
        </figcaption>
      )}
      <div className="flex gap-2">
        <div aria-hidden className="relative h-48 w-12 shrink-0 text-xs text-muted-foreground">
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 -translate-y-1/2 tabular-nums"
              style={{ top: `${y(tick)}%` }}
            >
              {formatChartValue(tick, format, true)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="group"
            tabIndex={0}
            aria-label={`${title} over time. Use the left and right arrow keys to read each point.`}
            className="relative h-48 touch-pan-y rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={() => setActive(null)}
            onKeyDown={step}
            onBlur={() => setActive(null)}
          >
            {ticks.map((tick) => (
              <span
                key={tick}
                aria-hidden
                className="absolute inset-x-0 border-t border-border"
                style={{ top: `${y(tick)}%` }}
              />
            ))}
            <svg
              aria-hidden
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
            >
              <polygon points={`0,100 ${line} 100,100`} fill="var(--primary)" opacity="0.08" />
              {compared && (
                <polyline
                  points={path((point) => point.previous ?? 0)}
                  fill="none"
                  stroke="var(--muted-foreground)"
                  strokeOpacity="0.5"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <polyline
                points={line}
                fill="none"
                stroke="var(--primary)"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {chosen && active !== null && (
              <>
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 w-px bg-muted-foreground/60"
                  style={{ left: `${x(active)}%` }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full bg-primary ring-2 ring-card"
                  style={{ left: `${x(active)}%`, top: `${y(chosen.value)}%` }}
                />
              </>
            )}
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-10"
              style={
                active !== null && x(active) > 50
                  ? { right: `calc(${100 - x(active)}% + 0.75rem)` }
                  : { left: `calc(${x(active ?? 0)}% + 0.75rem)` }
              }
            >
              {chosen && (
                <div className="rounded-lg border bg-popover px-3 py-2 text-xs whitespace-nowrap shadow-md">
                  <p className="text-muted-foreground">{chosen.label}</p>
                  <p className="mt-0.5 text-sm font-semibold">
                    {formatChartValue(chosen.value, format)}
                  </p>
                  {chosen.previous !== null && (
                    <p className="text-muted-foreground">
                      {formatChartValue(chosen.previous, format)} the period before
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
          <div
            aria-hidden
            className="mt-2 flex justify-between gap-2 text-xs text-muted-foreground"
          >
            {shown.map((index, position) => (
              <span
                key={index}
                // The middle dates are dropped on a phone, where five would run together.
                className={position % 2 === 1 ? 'hidden sm:inline' : undefined}
              >
                {points[index]?.label}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="text-sm">
        <summary className="w-fit cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:underline">
          Show as a table
        </summary>
        <div className="mt-2 max-h-64 overflow-y-auto">
          <table className="w-full text-left">
            <caption className="sr-only">{title} over time</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  When
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                  {title}
                </th>
                {compared && (
                  <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                    Before
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.key} className="border-t">
                  <td className="py-1.5 pr-3">{point.label}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {formatChartValue(point.value, format)}
                  </td>
                  {compared && (
                    <td className="py-1.5 pr-3 text-right text-muted-foreground tabular-nums">
                      {formatChartValue(point.previous ?? 0, format)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
