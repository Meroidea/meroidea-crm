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

/** Leave settings and adjustments (ADR-098). */
export const leaveSettingsSchema = z.object({
  annualLeaveWeeks: z.coerce.number().int().min(4).max(6),
  longServiceState: z
    .union([z.literal(''), z.null(), z.enum(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'])])
    .optional()
    .transform((value) => value || null),
  leaveLoadingPercent: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Use a percentage like 17.5')
    .refine((value) => Number(value) <= 100, 'At most 100'),
});
export type LeaveSettingsInput = z.output<typeof leaveSettingsSchema>;

export const adjustLeaveSchema = z.object({
  employeeId: z.uuid(),
  leaveKind: z.enum(['annual', 'personal', 'long_service']),
  /** Hours, negative to take some off: "7.6", "-3.8". */
  hours: z
    .string()
    .trim()
    .regex(/^-?\d{1,5}(\.\d{1,4})?$/, 'Use hours like 7.6 or -3.8'),
  reason: z.enum(['opening', 'adjusted']),
  effectiveDate: z.iso.date(),
  note: z.string().trim().min(3, 'Say why, for the record').max(300),
});
export type AdjustLeaveInput = z.output<typeof adjustLeaveSchema>;

/** Exporting what STP would report for a financial year (ADR-099). */
export const stpExportSchema = z.object({
  yearStart: z.iso
    .date()
    .refine((value) => value.endsWith('-07-01'), 'A financial year starts 1 July'),
  kind: z.enum(['payees', 'pay_events']),
});
export type StpExportInput = z.output<typeof stpExportSchema>;

const money = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use dollars and cents, like 111.36')
  .refine((value) => Number(value) > 0, 'More than zero');

/** Super sent to funds against released payslips (ADR-100). */
export const recordSuperPaymentSchema = z
  .object({
    sentOn: z.iso.date(),
    receivedOn: z.iso.date().nullable(),
    method: z.enum(['clearing_house', 'fund', 'other']),
    reference: z.string().trim().max(100),
    note: z.string().trim().max(300),
    items: z
      .array(z.object({ payslipId: z.uuid(), amount: money }))
      .min(1, 'Choose the super this pays')
      .max(500),
    /** Records it in the books from this bank account, when set. */
    bankAccountId: z.uuid().nullable(),
  })
  .refine((value) => value.receivedOn === null || value.receivedOn >= value.sentOn, {
    path: ['receivedOn'],
    message: 'The fund cannot receive it before it was sent',
  });
export type RecordSuperPaymentInput = z.output<typeof recordSuperPaymentSchema>;

export const markSuperReceivedSchema = z.object({
  paymentId: z.uuid(),
  receivedOn: z.iso.date(),
});
export type MarkSuperReceivedInput = z.output<typeof markSuperReceivedSchema>;

export const voidSuperPaymentSchema = z.object({
  paymentId: z.uuid(),
  reason: z.string().trim().min(3, 'Say why, for the record').max(300),
});
export type VoidSuperPaymentInput = z.output<typeof voidSuperPaymentSchema>;

export const postSuperPaymentSchema = z.object({
  paymentId: z.uuid(),
  bankAccountId: z.uuid(),
});
export type PostSuperPaymentInput = z.output<typeof postSuperPaymentSchema>;

const payrollTaxState = z.enum(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT']);
const optionalMoney = z
  .string()
  .trim()
  .regex(/^(\d{1,12}(\.\d{1,2})?)?$/, 'Use an amount like 1200000.00')
  .transform((value) => value || null);

/** Payroll tax (ADR-102): the state staff work in unless a person is set otherwise. */
export const payrollTaxSettingsSchema = z.object({
  defaultState: z.union([payrollTaxState, z.literal('')]).transform((value) => value || null),
});

export const payrollTaxRegistrationSchema = z.object({
  state: payrollTaxState,
  monthlyReturns: z.boolean(),
  concession: z.boolean(),
  groupDeduction: optionalMoney,
  enteredThreshold: optionalMoney,
  enteredRate: z
    .string()
    .trim()
    .regex(/^(\d{1,2}(\.\d{1,4})?)?$/, 'Use a rate like 4 or 6.85')
    .transform((value) => value || null),
});
export type PayrollTaxRegistrationInput = z.output<typeof payrollTaxRegistrationSchema>;

export const removePayrollTaxRegistrationSchema = z.object({ state: payrollTaxState });

export const payrollTaxPersonSchema = z.object({
  employeeId: z.uuid(),
  state: z.union([payrollTaxState, z.literal('')]).transform((value) => value || null),
});
export type PayrollTaxPersonInput = z.output<typeof payrollTaxPersonSchema>;

export const recordPayrollTaxReturnSchema = z.object({
  state: payrollTaxState,
  kind: z.enum(['monthly', 'annual']),
  periodStart: z.iso.date(),
  /** Taxable wages not on Meroidea payslips: fringe benefits, contractors (signed). */
  otherWages: z
    .string()
    .trim()
    .regex(/^(-?\d{1,12}(\.\d{1,2})?)?$/, 'Use an amount like 2500.00')
    .transform((value) => value || '0'),
  /** The tax the person expects, to refuse if the figures changed meanwhile. */
  expectedTax: z.string().regex(/^\d{1,12}\.\d{2}$/),
  lodgedOn: z.iso.date(),
  reference: z.string().trim().max(100),
  note: z.string().trim().max(300),
});
export type RecordPayrollTaxReturnInput = z.output<typeof recordPayrollTaxReturnSchema>;

export const voidPayrollTaxReturnSchema = z.object({
  id: z.uuid(),
  reason: z.string().trim().min(3, 'Say why, for the record').max(300),
});

const wagePart = z.enum([
  'ordinary',
  'overtime',
  'allowances',
  'bonuses',
  'directorsFees',
  'leaveTaken',
  'leavePaidOut',
  'parentalLeave',
  'workersComp',
  'superGuarantee',
]);

/** A workers' compensation policy and what its insurer's wage definition counts (ADR-105). */
export const workersCompPolicySchema = z.object({
  state: payrollTaxState,
  insurer: z
    .string()
    .trim()
    .max(120)
    .transform((value) => value || null),
  policyNumber: z
    .string()
    .trim()
    .max(60)
    .transform((value) => value || null),
  periodStartMonth: z.coerce.number().int().min(1).max(12),
  rate: z
    .string()
    .trim()
    .regex(/^(\d{1,2}(\.\d{1,4})?)?$/, 'A rate like 1.5')
    .transform((value) => value || null),
  includedParts: z.array(wagePart).min(1, 'Choose what the insurer’s definition counts'),
});
export type WorkersCompPolicyInput = z.output<typeof workersCompPolicySchema>;

export const recordWorkersCompSchema = z.object({
  state: payrollTaxState,
  periodStart: z.iso.date(),
  otherWages: z
    .string()
    .trim()
    .regex(/^(-?\d{1,12}(\.\d{1,2})?)?$/, 'Use an amount like 2500.00')
    .transform((value) => value || '0'),
  estimatedWages: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'The estimate for next year'),
  expectedPayslipWages: z.string().regex(/^\d{1,12}\.\d{2}$/),
  declaredOn: z.iso.date(),
  reference: z.string().trim().max(100),
  checked: z.literal(true, 'Confirm the parts match your insurer’s wage definition'),
});
export type RecordWorkersCompInput = z.output<typeof recordWorkersCompSchema>;
