import { z } from 'zod';

export const authoriseRosterSchema = z.object({
  rosterId: z.uuid(),
  paymentDate: z.iso.date('Choose the payment date'),
  /** Superannuation as a percentage of gross pay. */
  superRate: z
    .string()
    .trim()
    .regex(/^\d{1,2}(\.\d{1,2})?$/, 'Use a percentage like 12'),
  employerDetails: z
    .string()
    .trim()
    .max(400)
    .nullish()
    .transform((value) => value || null),
  /** Pay the rostered hours, or the approved timesheet entries for the same period. */
  hoursFrom: z.enum(['roster', 'timesheets']).default('roster'),
});

export const setTaxWithheldSchema = z.object({
  id: z.uuid(),
  taxWithheld: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use an amount like 152.00'),
});

export const rosterIdSchema = z.object({ rosterId: z.uuid() });
export const payslipIdSchema = z.object({ id: z.uuid() });

export type AuthoriseRosterInput = z.output<typeof authoriseRosterSchema>;

/** Pay items added to a draft payslip (ADR-097). Amounts as typed, dollars and cents. */
const itemAmount = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use an amount like 152.00')
  .refine((value) => Number(value) > 0, 'Enter more than zero');
const itemTitle = z.string().trim().min(2, 'Describe it').max(80);
const optionalSuperable = z.boolean().optional();

export const payItemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('leave'),
    stpCode: z.enum(['O', 'P', 'W', 'A', 'C', 'U']),
    leaveKind: z.enum(['annual', 'personal', 'long_service', 'other']),
    title: itemTitle,
    hours: z
      .string()
      .trim()
      .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Use hours like 7.6')
      .refine((value) => Number(value) > 0, 'Enter more than zero'),
    rate: itemAmount,
    superable: optionalSuperable,
  }),
  z.object({
    kind: z.enum(['bonus', 'directors_fees', 'other_earning']),
    title: itemTitle,
    amount: itemAmount,
    superable: optionalSuperable,
  }),
  z.object({
    kind: z.literal('allowance'),
    stpCode: z.enum(['CD', 'AD', 'LD', 'MD', 'RD', 'TD', 'KN', 'QN', 'OD']),
    title: itemTitle,
    amount: itemAmount,
    superable: optionalSuperable,
  }),
  z.object({
    kind: z.literal('salary_sacrifice'),
    stpCode: z.enum(['S', 'O']),
    title: itemTitle,
    amount: itemAmount,
  }),
  z.object({
    kind: z.literal('deduction'),
    /** Null for a deduction STP does not report (a staff purchase, say). */
    stpCode: z.enum(['F', 'W', 'G', 'D']).nullable(),
    title: itemTitle,
    amount: itemAmount,
  }),
]);

export const updatePayItemsSchema = z.object({
  id: z.uuid(),
  items: z.array(payItemSchema).max(30),
  /** Corrections to the ATO category of allowances worked out from the award, by line. */
  allowanceCodes: z
    .record(
      z.string().regex(/^\d{1,3}$/),
      z.enum(['CD', 'AD', 'LD', 'MD', 'RD', 'TD', 'KN', 'QN', 'OD']),
    )
    .default({}),
});

export type PayItemInput = z.output<typeof payItemSchema>;
export type UpdatePayItemsInput = z.output<typeof updatePayItemsSchema>;
