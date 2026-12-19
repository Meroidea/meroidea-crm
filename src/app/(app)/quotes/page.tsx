import { FilePlus2, ReceiptText } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/data/empty-state';
import { ListPagination } from '@/components/data/list-pagination';
import { PageHeader } from '@/components/data/page-header';
import { withParams } from '@/components/data/url';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { QuoteStateBadge } from '@/modules/quotes/components/quote-state-badge';
import { countQuotes, listQuotes } from '@/modules/quotes/queries';
import { quoteParamsSchema, type QuoteFilter } from '@/modules/quotes/schemas';
import { quoteNumber } from '@/modules/quotes/types';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Quotes' };

const FILTER_LABELS: Record<QuoteFilter, string> = {
  all: 'All',
  draft: 'Drafts',
  open: 'Waiting for the customer',
  accepted: 'Accepted',
  closed: 'Declined, withdrawn or expired',
};

const EMPTY: Record<QuoteFilter, string> = {
  all: 'Prepare a quote, email it, and the customer can accept it online.',
  draft: 'Every quote has been sent.',
  open: 'No quote is waiting for an answer.',
  accepted: 'No quote has been accepted yet.',
  closed: 'No quote has been declined, withdrawn or left to expire.',
};

export default async function QuotesPage({ searchParams }: PageProps<'/quotes'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'quotes.view');
  const params = quoteParamsSchema.parse(await searchParams);
  const status = params.status ?? 'all';
  const [{ items: quotes, nextBefore }, counts] = await Promise.all([
    listQuotes(ctx, { filter: status, before: params.cursor }),
    countQuotes(ctx),
  ]);
  const filters = {
    status: status === 'all' ? undefined : status,
    cursor: params.cursor ? String(params.cursor) : undefined,
  };

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Quotes"
        description="Priced offers your customers can accept online, ready to become invoices."
        actions={
          hasPermission(ctx, 'quotes.manage') ? (
            <Button asChild>
              <Link href="/quotes/new">
                <FilePlus2 aria-hidden /> New quote
              </Link>
            </Button>
          ) : undefined
        }
      />
      <nav aria-label="Show quotes" className="flex flex-wrap gap-1.5">
        {(Object.keys(FILTER_LABELS) as QuoteFilter[]).map((key) => (
          <Link
            key={key}
            href={withParams('/quotes', {}, { status: key === 'all' ? undefined : key })}
            aria-current={status === key ? 'page' : undefined}
            className={cn(
              'rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground',
              status === key && 'border-primary bg-primary/5 font-medium text-foreground',
            )}
          >
            {FILTER_LABELS[key]} <span className="tabular-nums">{counts[key]}</span>
          </Link>
        ))}
      </nav>
      <Card>
        <CardContent>
          {quotes.length === 0 ? (
            <EmptyState
              icon={ReceiptText}
              title={status === 'all' ? 'No quotes yet' : 'Nothing here'}
              description={EMPTY[status]}
            />
          ) : (
            <ul className="divide-y">
              {quotes.map((quote) => (
                <li key={quote.id}>
                  <Link
                    href={`/quotes/${quote.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 transition-colors hover:bg-muted/50"
                  >
                    <span className="w-20 font-medium tabular-nums">
                      {quoteNumber(quote.number)}
                    </span>
                    <span className="min-w-0 flex-1 basis-48">
                      <span className="block truncate font-medium">{quote.title}</span>
                      <span className="block truncate text-sm text-muted-foreground">
                        <span data-sensitive>{quote.customerName}</span> · valid until{' '}
                        {formatCalendarDate(quote.validUntil)}
                        {quote.ownerName ? ` · ${quote.ownerName}` : ''}
                      </span>
                    </span>
                    <span className="text-right tabular-nums">
                      {formatMoney(quote.total, quote.currency)}
                    </span>
                    <QuoteStateBadge state={quote.state} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <ListPagination
            pathname="/quotes"
            filters={filters}
            nextCursor={nextBefore ? String(nextBefore) : null}
            shown={quotes.length}
          />
        </CardContent>
      </Card>
    </div>
  );
}
