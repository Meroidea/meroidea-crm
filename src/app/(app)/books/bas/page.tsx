import { CalendarClock, FileCheck2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatCalendarDate } from '@/lib/format';
import {
  GST_BASIS_LABELS,
  GST_FREQUENCY_LABELS,
  REPORTING_METHOD_LABELS,
  addDays,
  statementName,
} from '@/modules/books/bas';
import { basOverview, type BasPeriodRow } from '@/modules/books/bas-queries';
import { BasSettingsForm } from '@/modules/books/components/bas-tools';
import { BooksNav } from '@/modules/books/components/books-nav';
import { formatAmount } from '@/modules/books/labels';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Activity statements' };

const STATUS: Record<
  BasPeriodRow['status'],
  { label: string; variant: 'default' | 'secondary' | 'outline' }
> = {
  lodged: { label: 'Lodged', variant: 'default' },
  draft: { label: 'Draft', variant: 'secondary' },
  not_started: { label: 'Ready to prepare', variant: 'outline' },
  in_progress: { label: 'Period running', variant: 'outline' },
};

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export default async function BasPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  const overview = await basOverview(ctx);
  if (!overview) redirect('/books');
  const { settings, periods, nextDue, today } = overview;
  const canPrepare = hasPermission(ctx, 'books.tax');
  const money = (value: string) => formatAmount(value, ctx.tenant.currency);

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Activity statements"
        description={`${GST_FREQUENCY_LABELS[settings.gstFrequency]} · ${GST_BASIS_LABELS[settings.gstBasis]} · ${REPORTING_METHOD_LABELS[settings.reportingMethod]}`}
      />
      <BooksNav current="/books/bas" />

      <p className="rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
        Meroidea works out each statement from your books, label by label, with the transactions
        behind every figure. Lodge it with the ATO in Online services for business (or through your
        agent), then record it here: that keeps the figures, and a BAS also locks its period. With
        monthly withholding, the months between BASs are on instalment activity statements (IAS).
      </p>

      {nextDue && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CalendarClock aria-hidden className="mt-0.5 size-5 text-primary" />
              <div>
                <p className="font-medium">
                  Next to lodge: {statementName(nextDue.form, nextDue.frequency)} {nextDue.label}
                </p>
                <p className="text-sm text-muted-foreground">
                  Due {formatCalendarDate(nextDue.dueDate)} ·{' '}
                  {nextDue.overdue ? (
                    <span className="font-medium text-destructive-text">
                      {daysBetween(nextDue.dueDate, today)} days overdue
                    </span>
                  ) : (
                    `${daysBetween(today, nextDue.dueDate)} days to go`
                  )}
                </p>
              </div>
            </div>
            <Button asChild>
              <Link href={`/books/bas/${nextDue.key}`}>
                <FileCheck2 aria-hidden /> {canPrepare ? 'Prepare statement' : 'View statement'}
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent>
          <h2 className="mb-2 font-medium">Periods</h2>
          {periods.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title="No periods yet"
              description="Statements appear here once the books cover a full period."
            />
          ) : (
            <ul className="divide-y">
              {periods.map((period) => {
                const status = STATUS[period.status];
                const net = period.netPayable ? Math.trunc(Number(period.netPayable)) : null;
                return (
                  <li key={period.key}>
                    <Link
                      href={`/books/bas/${period.key}`}
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 hover:bg-muted/50"
                    >
                      <span className="min-w-0 flex-1 basis-40 font-medium">
                        <span className="mr-2 text-xs font-normal text-muted-foreground">
                          {statementName(period.form, period.frequency)}
                        </span>
                        {period.label}
                      </span>
                      <span className="w-40 text-sm text-muted-foreground">
                        {period.status === 'lodged' && period.lodgedOn
                          ? `Lodged ${formatCalendarDate(period.lodgedOn)}`
                          : `Due ${formatCalendarDate(period.dueDate)}`}
                      </span>
                      <Badge variant={status.variant}>{status.label}</Badge>
                      {period.overdue && period.status !== 'in_progress' && (
                        <Badge variant="destructive">Overdue</Badge>
                      )}
                      <span className="w-36 text-right tabular-nums">
                        {net === null
                          ? ''
                          : net >= 0
                            ? `${money(String(net))} to pay`
                            : `${money(String(-net))} refund`}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="space-y-1">
            <h2 className="font-medium">GST and BAS settings</h2>
            <p className="text-sm text-muted-foreground">
              Match these to your ATO registration. Books started{' '}
              {formatCalendarDate(overview.booksStart)}; periods before that are not listed
              {settings.saved ? '' : '. These are the usual settings until someone saves them'}.
            </p>
          </div>
          {canPrepare ? (
            <BasSettingsForm
              defaults={{
                gstRegistered: settings.gstRegistered,
                gstFrequency: settings.gstFrequency,
                gstBasis: settings.gstBasis,
                reportingMethod: settings.reportingMethod,
                paygWithholding: settings.paygWithholding,
                paygWithholdingFrequency: settings.paygWithholdingFrequency ?? '',
                paygInstalments: settings.paygInstalments,
                paygInstalmentFrequency: settings.paygInstalmentFrequency,
                instalmentAmount: settings.instalmentAmount ?? '',
                instalmentRate: settings.instalmentRate ?? '',
                fuelTaxCredits: settings.fuelTaxCredits,
                wineEqualisationTax: settings.wineEqualisationTax,
                luxuryCarTax: settings.luxuryCarTax,
                fbtInstalments: settings.fbtInstalments,
                lodgesThroughAgent: settings.lodgesThroughAgent,
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Ask whoever prepares your BAS to change these. Due dates assume{' '}
              {settings.lodgesThroughAgent ? 'lodging through an agent' : 'you lodge yourself'}; the
              next period ends {formatCalendarDate(addDays(periods[0]?.end ?? today, 0))}.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
