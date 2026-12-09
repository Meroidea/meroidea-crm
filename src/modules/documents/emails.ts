import 'server-only';

import { renderEmail } from '@/server/email-template';

/**
 * The email that carries a customer's upload link (ADR-106 §16). It names the business and how
 * many documents are wanted, never which ones or anything about the person beyond their first
 * name: the link opens the list.
 */
export function documentRequestEmail(input: {
  business: { name: string; color: string | null };
  firstName: string;
  count: number;
  message: string | null;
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
  const what = input.count === 1 ? 'a document' : `${input.count} documents`;
  return {
    subject: `${input.business.name} has asked you for ${what}`,
    ...renderEmail({
      sender: { kind: 'business', name: input.business.name, color: input.business.color },
      preheader: `Upload ${what} for ${input.business.name}. No account needed.`,
      heading: 'Please upload your documents',
      blocks: [
        { type: 'paragraph', text: `Hi ${input.firstName},` },
        {
          type: 'paragraph',
          text: `${input.business.name} has asked you to upload ${what}. You don’t need an account: the button below opens the list.`,
        },
        ...(input.message ? [{ type: 'message' as const, text: input.message }] : []),
        { type: 'button', label: 'Upload documents', url: input.link },
        {
          type: 'note',
          text: `This link is for you only and works until ${until}. Please don’t forward it: anyone with it can add files to your request.`,
        },
      ],
      reason: `You received this because ${input.business.name} asked you for documents.`,
    }),
  };
}
