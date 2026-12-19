import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PrintButton } from '@/components/data/print-button';
import { formatCalendarDate, formatDateTime, formatMoney } from '@/lib/format';
import { listOpportunitiesForContact } from '@/modules/opportunities/queries';
import { QuoteStateBadge } from '@/modules/quotes/components/quote-state-badge';
import { QuoteActions, QuoteEditor } from '@/modules/quotes/components/quote-tools';
import { getQuote } from '@/modules/quotes/queries';
import { quoteIdSchema } from '@/modules/quotes/schemas';
import { quoteNumber, type QuoteDetail } from '@/modules/quotes/types';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Quote' };

function QuoteDocument({ quote }: { quote: QuoteDetail }) {
  const money = (value: string) => formatMoney(value, quote.currency);
  const taxed = Number(quote.taxRate) > 0;
  return (
    <article className="flex flex-col gap-5 rounded-xl border bg-card p-5">
      <header className="flex flex-wrap justify-between gap-4">
        <div>
          <p className="text-xs text-muted-foreground">Quote for</p>
          <p className="font-medium" data-sensitive>
            {quote.customerName}
          </p>
          {quote.customerEmail && (
            <p className="text-sm text-muted-foreground" data-sensitive>
              {quote.customerEmail}
            </p>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Dated</dt>
          <dd>{formatCalendarDate(quote.issueDate)}</dd>
          <dt className="text-muted-foreground">Valid until</dt>
          <dd>{formatCalendarDate(quote.validUntil)}</dd>
        </dl>
      </header>
      <h2 className="text-lg font-semibold">{quote.title}</h2>
      <ul className="divide-y rounded-lg border text-sm">
        {quote.lines.map((line) => (
          <li key={line.id} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="break-words">{line.description}</span>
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
      {quote.notes && <p className="text-sm whitespace-pre-line">{quote.notes}</p>}
      {quote.fromDetails && (
        <p className="text-xs whitespace-pre-line text-muted-foreground">{quote.fromDetails}</p>
      )}
    </article>
  );
}

export default async function QuotePage({ params, searchParams }: PageProps<'/quotes/[id]'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'quotes.view');
  const parsed = quoteIdSchema.safeParse(await params);
  const quote = parsed.success ? await getQuote(ctx, parsed.data.id) : null;
  if (!quote) notFound();
  const canManage = hasPermission(ctx, 'quotes.manage');
  const editing = canManage && quote.status === 'draft' && (await searchParams).edit === '1';
  const opportunities =
    editing && hasPermission(ctx, 'opportunities.view')
      ? (await listOpportunitiesForContact(ctx, quote.contactId))
          .filter((item) => item.status === 'open' || item.id === quote.opportunityId)
          .map(({ id, name }) => ({ id, name }))
      : [];
  const labels = ctx.tenant.labels;

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      <div className="no-print">
        <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
          <Link href="/quotes" className="underline-offset-4 hover:underline">
            Quotes
          </Link>{' '}
          / {quoteNumber(quote.number)}
        </nav>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{quoteNumber(quote.number)}</h1>
            <QuoteStateBadge state={quote.state} />
          </div>
          <div className="flex flex-wrap gap-2">
            {canManage && quote.status === 'draft' && !editing && (
              <Link
                href={`/quotes/${quote.id}?edit=1`}
                className="inline-flex h-8 items-center rounded-lg border px-3 text-sm font-medium hover:bg-muted"
              >
                Edit draft
              </Link>
            )}
            <PrintButton />
          </div>
        </div>
        <ul className="mt-2 flex flex-col gap-0.5 text-sm text-muted-foreground">
          <li>
            {labels.contact.singular}:{' '}
            <Link href={`/contacts/${quote.contactId}`} className="text-foreground hover:underline">
              {quote.contactName}
            </Link>
            {quote.opportunityId && quote.opportunityName && (
              <>
                {' · '}
                {labels.opportunity.singular}:{' '}
                <Link
                  href={`/opportunities/${quote.opportunityId}`}
                  className="text-foreground hover:underline"
                >
                  {quote.opportunityName}
                </Link>
              </>
            )}
          </li>
          {quote.status === 'draft' && <li>Not sent yet. You can still change anything.</li>}
          {quote.sentAt && <li>Sent {formatDateTime(ctx, quote.sentAt)}.</li>}
          {quote.decidedAt && (
            <li>
              {quote.status === 'accepted' ? 'Accepted' : 'Declined'} online by{' '}
              <span className="text-foreground" data-sensitive>
                {quote.decisionName}
              </span>{' '}
              on {formatDateTime(ctx, quote.decidedAt)}.
            </li>
          )}
          {quote.decisionNote && (
            <li className="whitespace-pre-line" data-sensitive>
              Their reason: {quote.decisionNote}
            </li>
          )}
          {quote.status === 'withdrawn' && (
            <li>Withdrawn: the customer can no longer accept it.</li>
          )}
          {quote.invoiceId && (
            <li>
              Invoiced:{' '}
              <Link
                href={`/invoices/${quote.invoiceId}`}
                className="text-foreground hover:underline"
              >
                open the invoice
              </Link>
            </li>
          )}
        </ul>
      </div>

      {editing ? (
        <QuoteEditor
          quote={quote}
          currency={quote.currency}
          contactName={quote.contactName}
          opportunities={opportunities}
          defaults={{
            contactId: quote.contactId,
            opportunityId: quote.opportunityId,
            customerName: quote.customerName,
            customerEmail: quote.customerEmail,
            fromDetails: '',
            issueDate: quote.issueDate,
            validUntil: quote.validUntil,
            taxRate: '0',
          }}
        />
      ) : (
        <>
          {canManage && (
            <QuoteActions
              id={quote.id}
              status={quote.status}
              expired={quote.state === 'expired'}
              hasInvoice={Boolean(quote.invoiceId)}
              canInvoice={hasPermission(ctx, 'invoices.manage')}
            />
          )}
          <QuoteDocument quote={quote} />
        </>
      )}
    </div>
  );
}
