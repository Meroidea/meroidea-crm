import { CircleSlash, FileUp, FolderKanban, ReceiptText, Route } from 'lucide-react';
import type { Metadata } from 'next';

import { BrandMark, BrandTheme } from '@/components/brand/brand-mark';
import { DotBackground } from '@/components/layout/dot-background';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CustomerUpload } from '@/modules/documents/components/customer-upload';
import { QuoteAnswer } from '@/modules/portal/components/quote-answer';
import { getPortalView, type PortalQuote, type PortalView } from '@/modules/portal/public';
import { portalTokenSchema } from '@/modules/portal/schemas';
import { QUOTE_STATE_LABELS } from '@/modules/quotes/types';

// The address itself is the secret: keep it out of search engines and out of Referer headers.
export const metadata: Metadata = {
  title: 'Your page',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

const PROJECT_STATUS: Record<string, string> = {
  active: 'Under way',
  on_hold: 'On hold',
  completed: 'Completed',
};

function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${value * 100}%` }} />
    </div>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Route;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Icon aria-hidden className="size-4 text-primary" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function QuoteCard({
  token,
  quote,
  view,
}: {
  token: string;
  quote: PortalQuote;
  view: PortalView;
}) {
  const money = (value: string) => formatMoney(value, quote.currency);
  const taxed = Number(quote.taxRate) > 0;
  const decided =
    quote.decidedAt &&
    new Intl.DateTimeFormat('en-AU', { timeZone: view.timezone, dateStyle: 'long' }).format(
      quote.decidedAt,
    );
  return (
    <Card>
      <CardHeader className="gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            {quote.number}, {quote.title}
          </CardTitle>
          <Badge
            variant="outline"
            className={cn(
              'border-transparent',
              quote.state === 'accepted' && 'bg-primary/10 text-positive-text',
              quote.state === 'sent' && 'bg-accent text-accent-foreground',
              (quote.state === 'declined' || quote.state === 'expired') &&
                'bg-muted text-muted-foreground',
            )}
          >
            {quote.state === 'sent' ? 'Waiting for your answer' : QUOTE_STATE_LABELS[quote.state]}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Dated {formatCalendarDate(quote.issueDate)}, valid until{' '}
          {formatCalendarDate(quote.validUntil)}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ul className="flex flex-col divide-y border-y text-sm">
          {quote.lines.map((line, index) => (
            <li key={index} className="flex items-start justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="wrap-anywhere">{line.description}</span>
                <span className="block text-xs text-muted-foreground">
                  {Number(line.quantity)} × {money(line.unitPrice)}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">{money(line.lineTotal)}</span>
            </li>
          ))}
        </ul>
        <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="text-right tabular-nums">{money(quote.subtotal)}</dd>
          {taxed && (
            <>
              <dt className="text-muted-foreground">Tax ({Number(quote.taxRate)}%)</dt>
              <dd className="text-right tabular-nums">{money(quote.taxTotal)}</dd>
            </>
          )}
          <dt className="font-semibold">Total</dt>
          <dd className="text-right font-semibold tabular-nums">{money(quote.total)}</dd>
        </dl>
        {quote.notes && (
          <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm whitespace-pre-line">
            {quote.notes}
          </p>
        )}
        {quote.fromDetails && (
          <p className="text-xs whitespace-pre-line text-muted-foreground">{quote.fromDetails}</p>
        )}
        {quote.state === 'sent' && (
          <QuoteAnswer token={token} quoteId={quote.id} total={money(quote.total)} />
        )}
        {decided && quote.decisionName && (
          <p className="text-sm text-muted-foreground">
            {quote.status === 'accepted' ? 'Accepted' : 'Declined'} by {quote.decisionName} on{' '}
            {decided}.
          </p>
        )}
        {quote.state === 'expired' && (
          <p className="text-sm text-muted-foreground">
            This quote has expired. Ask {view.business.name} for a new one.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default async function PortalPage({ params }: PageProps<'/portal/[token]'>) {
  const { token } = await params;
  const view = portalTokenSchema.safeParse(token).success ? await getPortalView(token) : null;

  return (
    <div className="relative isolate flex min-h-svh flex-col items-center px-4 py-8">
      <DotBackground />
      {view && <BrandTheme color={view.business.color} />}
      <div className="flex w-full max-w-2xl flex-col gap-6">
        {view ? (
          <>
            <header className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <BrandMark
                  name={view.business.name}
                  slug={view.business.slug}
                  logoVersion={view.business.logoVersion}
                  color={view.business.color}
                  customerFacing
                  className="size-10 text-lg"
                />
                <p className="min-w-0 truncate text-sm font-semibold">{view.business.name}</p>
              </div>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">Hi {view.firstName}</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  Your private page with {view.business.name}. Open until{' '}
                  {new Intl.DateTimeFormat('en-AU', {
                    timeZone: view.timezone,
                    dateStyle: 'long',
                  }).format(view.expiresAt)}
                  .
                </p>
              </div>
            </header>

            {view.opportunities.length > 0 && (
              <Section icon={Route} title="Where things are">
                <ul className="flex flex-col gap-3">
                  {view.opportunities.map((deal) => (
                    <li key={deal.id} className="border-t pt-4 first:border-t-0 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 font-medium wrap-anywhere">{deal.name}</span>
                        <Badge variant="outline">
                          {deal.status === 'won' ? 'Complete' : deal.stageName}
                        </Badge>
                      </div>
                      <div className="mt-3 flex items-center gap-3">
                        <Progress value={deal.step / deal.steps} label={`${deal.name} progress`} />
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          Step {deal.step} of {deal.steps}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {view.projects.length > 0 && (
              <Section icon={FolderKanban} title="Work in progress">
                <ul className="flex flex-col gap-3">
                  {view.projects.map((project) => (
                    <li key={project.id} className="border-t pt-4 first:border-t-0 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 font-medium wrap-anywhere">{project.name}</span>
                        <Badge variant="outline">
                          {PROJECT_STATUS[project.status] ?? project.status}
                        </Badge>
                      </div>
                      {project.total > 0 && (
                        <div className="mt-3 flex items-center gap-3">
                          <Progress
                            value={project.done / project.total}
                            label={`${project.name} progress`}
                          />
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {project.done} of {project.total} done
                          </span>
                        </div>
                      )}
                      {project.dueOn && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Due {formatCalendarDate(project.dueOn)}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            {view.quotes.length > 0 && (
              <Section icon={ReceiptText} title="Quotes">
                {view.quotes.map((quote) => (
                  <QuoteCard key={quote.id} token={token} quote={quote} view={view} />
                ))}
              </Section>
            )}

            {view.uploads.length > 0 && (
              <Section icon={FileUp} title="Documents we need">
                <CustomerUpload token={token} items={view.uploads} />
              </Section>
            )}

            {view.opportunities.length === 0 &&
              view.projects.length === 0 &&
              view.quotes.length === 0 &&
              view.uploads.length === 0 && (
                <p className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
                  Nothing to show yet. {view.business.name} will add updates here.
                </p>
              )}
          </>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CircleSlash aria-hidden className="size-5" />
                This link is no longer valid
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              It may have expired or been withdrawn. Ask the business that sent it to you for a new
              link.
            </CardContent>
          </Card>
        )}
        <p className="text-center text-xs text-muted-foreground">
          This page is private to you. Please don’t share its address.
        </p>
      </div>
    </div>
  );
}
