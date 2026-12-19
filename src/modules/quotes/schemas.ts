import { z } from 'zod';

const isoDate = z.iso.date('Use a valid date');
const required = (max: number, message: string) => z.string().trim().min(1, message).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const optionalId = z
  .union([z.literal(''), z.null(), z.uuid()])
  .optional()
  .transform((value) => value || null);

export const saveQuoteSchema = z
  .object({
    /** Present when editing a draft. */
    id: z.uuid().optional(),
    contactId: z.uuid('Choose who the quote is for'),
    opportunityId: optionalId,
    title: required(200, 'Say what the quote is for'),
    customerName: required(160, 'Who should the quote be addressed to?'),
    customerEmail: z
      .union([z.literal(''), z.null(), z.email('Enter a valid email address').max(200)])
      .optional()
      .transform((value) => (value ? value.toLowerCase() : null)),
    fromDetails: optionalText(400),
    issueDate: isoDate,
    validUntil: isoDate,
    taxRate: z
      .string()
      .trim()
      .regex(/^\d{1,2}(\.\d{1,2})?$|^100(\.0{1,2})?$/, 'Use a percentage like 10'),
    notes: optionalText(1500),
    lines: z
      .array(
        z.object({
          description: required(300, 'Describe this line'),
          quantity: z
            .string()
            .trim()
            .regex(/^\d{1,7}(\.\d{1,3})?$/, 'Use a quantity like 2 or 1.5')
            .refine((value) => Number(value) > 0, 'Enter more than zero'),
          unitPrice: z
            .string()
            .trim()
            .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use an amount like 120.00'),
        }),
      )
      .min(1, 'Add at least one line')
      .max(100),
  })
  .refine((value) => value.validUntil >= value.issueDate, {
    path: ['validUntil'],
    message: 'The quote would expire before it is dated',
  });

export const quoteIdSchema = z.object({ id: z.uuid() });

export const QUOTE_FILTERS = ['all', 'draft', 'open', 'accepted', 'closed'] as const;
export type QuoteFilter = (typeof QUOTE_FILTERS)[number];

export const quoteParamsSchema = z.object({
  status: z.enum(QUOTE_FILTERS).optional().catch(undefined),
  cursor: z.coerce.number().int().positive().optional().catch(undefined),
});

export const newQuoteParamsSchema = z.object({
  contactId: z.uuid().optional().catch(undefined),
  opportunityId: z.uuid().optional().catch(undefined),
});

export type QuoteFormValues = z.input<typeof saveQuoteSchema>;
export type SaveQuoteInput = z.output<typeof saveQuoteSchema>;
