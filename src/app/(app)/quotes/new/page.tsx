import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/data/page-header';
import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { getContact } from '@/modules/contacts/queries';
import { defaultTaxRate } from '@/modules/invoices/types';
import { listOpportunitiesForContact } from '@/modules/opportunities/queries';
import { QuoteContactPicker, QuoteEditor } from '@/modules/quotes/components/quote-tools';
import { getLastQuoteFromDetails } from '@/modules/quotes/queries';
import { newQuoteParamsSchema } from '@/modules/quotes/schemas';
import { DEFAULT_QUOTE_DAYS } from '@/modules/quotes/types';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'New quote' };

export default async function NewQuotePage({ searchParams }: PageProps<'/quotes/new'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'quotes.manage');
  const params = newQuoteParamsSchema.parse(await searchParams);
  const contactLabel = ctx.tenant.labels.contact.singular;

  if (!params.contactId) {
    return (
      <div className="flex w-full max-w-4xl flex-col gap-5">
        <PageHeader
          title="New quote"
          description="Saved as a draft first. Nothing is sent until you choose to."
        />
        <QuoteContactPicker label={contactLabel} />
      </div>
    );
  }

  const contact = await getContact(ctx, params.contactId).catch((error: unknown) => {
    if (error instanceof AppError && error.code === 'NOT_FOUND') return null;
    throw error;
  });
  if (!contact) notFound();
  const opportunities = hasPermission(ctx, 'opportunities.view')
    ? (await listOpportunitiesForContact(ctx, contact.id))
        .filter((opportunity) => opportunity.status === 'open')
        .map(({ id, name }) => ({ id, name }))
    : [];
  const today = zonedToday(ctx.tenant.timezone);

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      <PageHeader
        title="New quote"
        description="Saved as a draft first. Nothing is sent until you choose to."
      />
      <QuoteEditor
        currency={ctx.tenant.currency}
        contactName={contact.fullName}
        opportunities={opportunities}
        defaults={{
          contactId: contact.id,
          opportunityId: opportunities.some((item) => item.id === params.opportunityId)
            ? (params.opportunityId ?? null)
            : null,
          customerName: contact.fullName,
          customerEmail: contact.email,
          fromDetails: (await getLastQuoteFromDetails(ctx)) ?? ctx.tenant.name,
          issueDate: today,
          validUntil: addDaysToDate(today, DEFAULT_QUOTE_DAYS),
          taxRate: defaultTaxRate(ctx.tenant.country),
        }}
      />
    </div>
  );
}
