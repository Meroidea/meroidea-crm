export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'withdrawn';

/** What people see: a sent quote past its date reads as expired, though it is still `sent`. */
export type QuoteState = QuoteStatus | 'expired';

export type QuoteRow = {
  id: string;
  number: number;
  status: QuoteStatus;
  state: QuoteState;
  title: string;
  customerName: string;
  contactId: string;
  opportunityId: string | null;
  issueDate: string;
  validUntil: string;
  total: string;
  currency: string;
  ownerName: string | null;
};

export type QuoteLineRow = {
  id: string;
  description: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
};

export type QuoteDetail = QuoteRow & {
  ownerUserId: string | null;
  contactName: string;
  opportunityName: string | null;
  customerEmail: string | null;
  fromDetails: string | null;
  notes: string | null;
  taxRate: string;
  subtotal: string;
  taxTotal: string;
  sentAt: Date | null;
  decidedAt: Date | null;
  decisionName: string | null;
  decisionNote: string | null;
  invoiceId: string | null;
  lines: QuoteLineRow[];
};

export const quoteNumber = (number: number) => `Q-${String(number).padStart(4, '0')}`;

/** Days a quote stays open unless someone chooses otherwise. */
export const DEFAULT_QUOTE_DAYS = 30;

export function quoteState(status: QuoteStatus, validUntil: string, today: string): QuoteState {
  return status === 'sent' && validUntil < today ? 'expired' : status;
}

export const QUOTE_STATE_LABELS: Record<QuoteState, string> = {
  draft: 'Draft',
  sent: 'Waiting for the customer',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
};
