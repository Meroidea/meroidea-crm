import { z } from 'zod';

const isoDate = z.iso.date('Use a valid date');
const money = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use an amount like 120.00');
const optionalMoney = z
  .union([z.literal(''), z.null(), money])
  .optional()
  .transform((value) => value || null);
const optionalId = z
  .union([z.literal(''), z.null(), z.uuid()])
  .optional()
  .transform((value) => value || null);

/** A day's takings, typed in or sent by a point of sale (ADR-117). Gross includes tax. */
export const dailySaleSchema = z
  .object({
    businessDate: isoDate,
    location: z
      .string()
      .trim()
      .max(80)
      .nullish()
      .transform((value) => value ?? ''),
    gross: money,
    tax: optionalMoney.transform((value) => value ?? '0'),
    cash: optionalMoney,
    card: optionalMoney,
    other: optionalMoney,
    transactions: z.coerce.number().int().min(0).max(1_000_000).nullish(),
    notes: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((value) => value || null),
  })
  .refine((value) => Number(value.tax) <= Number(value.gross), {
    message: 'Tax is part of the gross, so it cannot be more than it',
    path: ['tax'],
  });
export type DailySaleInput = z.output<typeof dailySaleSchema>;
export type DailySaleFormValues = z.input<typeof dailySaleSchema>;

export const saveDailySaleSchema = dailySaleSchema.and(z.object({ id: z.uuid().optional() }));

export const dailySaleIdSchema = z.object({ id: z.uuid() });

/** Where a day's takings go in the books. */
export const salesPostingSchema = z.object({
  bankAccountId: z.uuid('Choose the bank account the takings go into'),
  incomeAccountId: z.uuid('Choose the income account'),
  taxCodeId: optionalId,
});
export type SalesPosting = z.output<typeof salesPostingSchema>;

export const postDailySaleSchema = salesPostingSchema.and(z.object({ id: z.uuid() }));
