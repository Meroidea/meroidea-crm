import { FilePlus2 } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/format';
import { QuoteStateBadge } from '@/modules/quotes/components/quote-state-badge';
import { quoteNumber, type QuoteRow } from '@/modules/quotes/types';

/** A person's or an opportunity's quotes, on its page. */
export function RecordQuotes({ quotes, newHref }: { quotes: QuoteRow[]; newHref: string | null }) {
  return (
    <div className="flex flex-col gap-2">
      {quotes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No quotes yet. Prepare one and email it for them to accept online.
        </p>
      ) : (
        <ul className="divide-y">
          {quotes.map((quote) => (
            <li key={quote.id}>
              <Link
                href={`/quotes/${quote.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm hover:bg-muted/50"
              >
                <span className="w-16 font-medium tabular-nums">{quoteNumber(quote.number)}</span>
                <span className="min-w-0 flex-1 basis-32 truncate">{quote.title}</span>
                <span className="tabular-nums">{formatMoney(quote.total, quote.currency)}</span>
                <QuoteStateBadge state={quote.state} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {newHref && (
        <div>
          <Button asChild size="sm" variant="outline">
            <Link href={newHref}>
              <FilePlus2 aria-hidden /> New quote
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}
