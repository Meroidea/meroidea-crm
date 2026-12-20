import { z } from 'zod';

import { WEBHOOK_EVENT_KEYS } from './events';

const name = z.string().trim().min(1, 'Give it a name').max(80, 'Keep it under 80 characters');
const optionalId = z
  .union([z.literal(''), z.null(), z.uuid()])
  .optional()
  .transform((value) => value || null);

export const createWebhookKeySchema = z.object({
  name,
  kind: z.enum(['pos_sales', 'invoice_status']),
});
export type CreateWebhookKeyInput = z.output<typeof createWebhookKeySchema>;

/** Where a point of sale's days are posted in the books; all three empty means "don't post". */
export const webhookKeySettingsSchema = z.object({
  id: z.uuid(),
  name,
  bankAccountId: optionalId,
  incomeAccountId: optionalId,
  taxCodeId: optionalId,
});
export type WebhookKeySettingsInput = z.output<typeof webhookKeySettingsSchema>;
export type WebhookKeySettingsValues = z.input<typeof webhookKeySettingsSchema>;

export const webhookIdSchema = z.object({ id: z.uuid() });

export const webhookEndpointSchema = z.object({
  id: z.uuid().optional(),
  name,
  url: z
    .string()
    .trim()
    .max(500, 'Keep the address under 500 characters')
    .regex(/^https:\/\//i, 'Use an https:// address'),
  events: z.array(z.enum(WEBHOOK_EVENT_KEYS)).min(1, 'Choose at least one event').max(20),
});
export type WebhookEndpointInput = z.output<typeof webhookEndpointSchema>;
export type WebhookEndpointValues = z.input<typeof webhookEndpointSchema>;

export const webhookEndpointActiveSchema = z.object({ id: z.uuid(), active: z.boolean() });

/** The stored posting settings of a point-of-sale key. */
export const posSettingsSchema = z
  .object({
    bankAccountId: z.uuid().nullish(),
    incomeAccountId: z.uuid().nullish(),
    taxCodeId: z.uuid().nullish(),
  })
  .catch({});

const money = z
  .union([z.string(), z.number()])
  .transform((value) => (typeof value === 'number' ? value.toFixed(2) : value.trim()))
  .pipe(z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use an amount like 120.00'));
const optionalMoney = money.nullish();

/** What a point of sale sends: one day's totals (ADR-117). Gross includes tax. */
export const inboundPosSaleSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    date: z.iso.date(),
    location: z.string().trim().max(80).nullish(),
    gross: money,
    tax: optionalMoney,
    cash: optionalMoney,
    card: optionalMoney,
    other: optionalMoney,
    transactions: z.number().int().min(0).max(1_000_000).nullish(),
    notes: z.string().trim().max(500).nullish(),
  })
  .refine((value) => Number(value.tax ?? 0) <= Number(value.gross), {
    message: 'tax cannot be more than gross',
    path: ['tax'],
  });

/** What an accounting system sends: an invoice it marked paid or void. */
export const inboundInvoiceStatusSchema = z.object({
  id: z.string().trim().min(1).max(120),
  invoice: z.union([
    z.number().int().positive(),
    z
      .string()
      .trim()
      .regex(/^(INV-)?\d{1,9}$/i, 'Use the invoice number, like INV-0042'),
  ]),
  status: z.enum(['paid', 'void']),
  date: z.iso.date().nullish(),
  reference: z.string().trim().max(100).nullish(),
});
