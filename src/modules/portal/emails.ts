import 'server-only';

import { renderEmail } from '@/server/email-template';

/**
 * The email that carries a customer's portal link (ADR-116). It names the business and the
 * person's first name only: what the portal shows stays behind the link.
 */
export function portalLinkEmail(input: {
  business: { name: string; color: string | null };
  firstName: string;
  link: string;
  expiresAt: Date;
  timezone: string;
}) {
  const until = new Intl.DateTimeFormat('en-AU', {
    timeZone: input.timezone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(input.expiresAt);
  return {
    subject: `Your page with ${input.business.name}`,
    ...renderEmail({
      sender: { kind: 'business', name: input.business.name, color: input.business.color },
      preheader: `See where things are with ${input.business.name}. No account needed.`,
      heading: 'Your private page',
      blocks: [
        { type: 'paragraph', text: `Hi ${input.firstName},` },
        {
          type: 'paragraph',
          text: `${input.business.name} has shared a private page with you. You can see where things are up to, answer quotes and upload anything they have asked for. You don’t need an account.`,
        },
        { type: 'button', label: 'Open your page', url: input.link },
        {
          type: 'note',
          text: `This link is for you only and works until ${until}. Please don’t forward it: anyone with it can see your page.`,
        },
      ],
      reason: `You received this because ${input.business.name} shared a page with you.`,
    }),
  };
}

/** The email that sends a quote. With a portal link the customer can accept or decline online. */
export function quoteEmail(input: {
  business: { name: string; color: string | null };
  customerName: string;
  number: string;
  title: string;
  total: string;
  validUntil: string;
  notes: string | null;
  link: string | null;
}) {
  return {
    subject: `Quote ${input.number} from ${input.business.name}`,
    ...renderEmail({
      sender: { kind: 'business', name: input.business.name, color: input.business.color },
      preheader: `Quote ${input.number}: ${input.total}, valid until ${input.validUntil}.`,
      heading: `Quote ${input.number}`,
      blocks: [
        { type: 'paragraph', text: `Hi ${input.customerName},` },
        {
          type: 'paragraph',
          text: `${input.business.name} has sent you a quote for ${input.title}.`,
        },
        {
          type: 'details',
          rows: [
            { label: 'Quote', value: input.number },
            { label: 'Total', value: input.total },
            { label: 'Valid until', value: input.validUntil },
          ],
        },
        ...(input.notes ? [{ type: 'message' as const, text: input.notes }] : []),
        ...(input.link
          ? [
              { type: 'button' as const, label: 'View and answer the quote', url: input.link },
              {
                type: 'note' as const,
                text: 'This link is for you only. Please don’t forward it: anyone with it can answer the quote for you.',
              },
            ]
          : [
              {
                type: 'note' as const,
                text: `Reply to this email to accept the quote or ask a question.`,
              },
            ]),
      ],
      reason: `You received this because ${input.business.name} prepared a quote for you.`,
    }),
  };
}
