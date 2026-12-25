import { ChevronLeft, ChevronRight, HandCoins } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { sumMoney } from '@/modules/books/money';
import { AddDailySaleButton, DailySaleActions } from '@/modules/sales/components/daily-sales-tools';
import { getSalesPostingChoices, listDailySales } from '@/modules/sales/queries';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Daily sales' };

const paramsSchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
});

function shiftMonth(month: string, by: number): string {
  const [year = 0, index = 1] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, index - 1 + by, 1));
  return date.toISOString().slice(0, 7);
}

function lastDay(month: string): string {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

export default async function DailySalesPage({ searchParams }: PageProps<'/sales'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'sales.view');
  const today = zonedToday(ctx.tenant.timezone);
  const month = paramsSchema.parse(await searchParams).month ?? today.slice(0, 7);
  const canRecord = hasPermission(ctx, 'sales.record');
  const [days, books] = await Promise.all([
    listDailySales(ctx, { from: `${month}-01`, to: lastDay(month) }),
    canRecord ? getSalesPostingChoices(ctx) : null,
  ]);
  const money = (value: string | null) => formatMoney(value ?? '0', ctx.tenant.currency);
  const totals = {
    gross: sumMoney(days.map((day) => day.gross)),
    tax: sumMoney(days.map((day) => day.tax)),
    cash: sumMoney(days.map((day) => day.cash)),
    card: sumMoney(days.map((day) => day.card)),
    other: sumMoney(days.map((day) => day.other)),
  };
  const notPosted = days.filter((day) => !day.posted).length;
  const monthLabel = new Intl.DateTimeFormat('en-AU', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Daily sales"
        description="Each day’s takings by location, from your point of sale or typed in."
        actions={canRecord && <AddDailySaleButton today={today} />}
      />

      <div className="flex items-center justify-between gap-2">
        <Button asChild variant="outline" size="icon" aria-label="Previous month">
          <Link href={`/sales?month=${shiftMonth(month, -1)}`}>
            <ChevronLeft aria-hidden />
          </Link>
        </Button>
        <p className="font-medium">{monthLabel}</p>
        <Button asChild variant="outline" size="icon" aria-label="Next month">
          <Link href={`/sales?month=${shiftMonth(month, 1)}`}>
            <ChevronRight aria-hidden />
          </Link>
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Gross takings', value: money(totals.gross) },
          { label: 'Tax included', value: money(totals.tax) },
          { label: 'Cash / card', value: `${money(totals.cash)} / ${money(totals.card)}` },
          {
            label: books ? 'Not in the books' : 'Days recorded',
            value: books ? String(notPosted) : String(days.length),
          },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border bg-card p-4">
            <p className="truncate text-lg font-semibold tabular-nums">{stat.value}</p>
            <p className="text-xs text-muted-foreground">{stat.label}</p>
          </div>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          {days.length === 0 ? (
            <EmptyState
              icon={HandCoins}
              title="No takings this month"
              description="Add today’s takings by hand, or connect your point of sale in Settings and they arrive by themselves."
            />
          ) : (
            <ul className="flex flex-col divide-y">
              {days.map((day) => (
                <li
                  key={day.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {formatCalendarDate(day.businessDate)}
                      {day.location ? `, ${day.location}` : ''}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {day.source === 'webhook'
                        ? `From ${day.sourceName ?? 'a point of sale'}`
                        : 'Typed in'}
                      {day.transactions !== null ? `, ${day.transactions} sales` : ''}
                      {day.cash !== null ? `, cash ${money(day.cash)}` : ''}
                      {day.card !== null ? `, card ${money(day.card)}` : ''}
                      {day.other !== null ? `, other ${money(day.other)}` : ''}
                    </p>
                    {day.postingError && !day.posted && (
                      <p className="text-xs text-destructive-text">{day.postingError}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <p className="text-sm font-semibold tabular-nums">{money(day.gross)}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        tax {money(day.tax)}
                      </p>
                    </div>
                    {day.posted && <Badge variant="secondary">In the books</Badge>}
                    <DailySaleActions
                      sale={day}
                      today={today}
                      canRecord={canRecord}
                      books={books}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
