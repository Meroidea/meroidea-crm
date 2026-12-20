/**
 * What a business can send out (ADR-117). Each event is written by a database trigger
 * (`app.webhook_emit`), so a webhook only ever reports something that really happened.
 */
export const WEBHOOK_EVENTS = [
  { key: 'contact.created', label: 'A contact is added', feature: 'contacts' },
  { key: 'opportunity.created', label: 'An opportunity is added', feature: 'opportunities' },
  {
    key: 'opportunity.stage_changed',
    label: 'An opportunity moves stage',
    feature: 'opportunities',
  },
  { key: 'opportunity.won', label: 'An opportunity is won', feature: 'opportunities' },
  { key: 'opportunity.lost', label: 'An opportunity is lost', feature: 'opportunities' },
  { key: 'task.completed', label: 'A task is completed', feature: 'tasks' },
  { key: 'quote.accepted', label: 'A quote is accepted', feature: 'quotes' },
  { key: 'quote.declined', label: 'A quote is declined', feature: 'quotes' },
  { key: 'invoice.sent', label: 'An invoice is sent', feature: 'invoices' },
  { key: 'invoice.paid', label: 'An invoice is paid', feature: 'invoices' },
  { key: 'invoice.void', label: 'An invoice is voided', feature: 'invoices' },
] as const;

export type WebhookEventKey = (typeof WEBHOOK_EVENTS)[number]['key'];

export const WEBHOOK_EVENT_KEYS = WEBHOOK_EVENTS.map((event) => event.key) as [
  WebhookEventKey,
  ...WebhookEventKey[],
];

export function webhookEventLabel(key: string): string {
  if (key === 'ping') return 'Test';
  return WEBHOOK_EVENTS.find((event) => event.key === key)?.label ?? key;
}

export const WEBHOOK_KEY_KINDS = [
  {
    key: 'pos_sales',
    label: 'Daily sales from a point of sale',
    path: 'pos-sales',
    feature: 'daily_sales',
  },
  {
    key: 'invoice_status',
    label: 'Invoice paid or voided by accounting',
    path: 'invoice-status',
    feature: 'invoices',
  },
] as const;

export type WebhookKeyKind = (typeof WEBHOOK_KEY_KINDS)[number]['key'];

/** Failed deliveries are tried again after these waits, then given up. */
export const RETRY_MINUTES = [1, 5, 30, 120, 360, 720] as const;
/** An endpoint pauses itself after this many deliveries in a row are given up. */
export const PAUSE_AFTER_ABANDONED = 5;
