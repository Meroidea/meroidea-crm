import { z } from 'zod';

import { isValidAbn } from '@/lib/abn';

import { ACCOUNT_TYPES } from './packs';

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
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use an amount like 120.00')
  .refine((value) => Number(value) > 0, 'Enter more than zero');
const optionalAmount = z
  .string()
  .trim()
  .regex(/^(\d{1,12}(\.\d{1,2})?)?$/, 'Use an amount like 120.00')
  .optional()
  .transform((value) => value || '');

export const setupBooksSchema = z.object({
  country: z.enum(['AU']),
  startDate: isoDate,
  financialYearStartMonth: z.coerce.number().int().min(1).max(12),
});

export const moneySchema = z.object({
  kind: z.enum(['money_in', 'money_out']),
  date: isoDate,
  bankAccountId: z.uuid('Choose a bank account'),
  contactName: optionalText(150),
  reference: optionalText(100),
  description: required(300, 'Say what this was for'),
  amountsAre: z.enum(['inclusive', 'exclusive', 'no_tax']),
  items: z
    .array(
      z.object({
        accountId: z.uuid('Choose an account'),
        description: optionalText(300),
        amount,
        taxCodeId: optionalId,
      }),
    )
    .min(1, 'Add at least one line')
    .max(50),
});

export const transferSchema = z.object({
  date: isoDate,
  fromAccountId: z.uuid('Choose where the money came from'),
  toAccountId: z.uuid('Choose where the money went'),
  amount,
  description: required(300, 'Say what this transfer was for'),
  reference: optionalText(100),
});

export const journalSchema = z.object({
  kind: z.enum(['journal', 'opening_balance']),
  date: isoDate,
  description: required(300, 'Give the journal a narration'),
  reference: optionalText(100),
  isAdjustment: z.boolean().optional().default(false),
  lines: z
    .array(
      z.object({
        accountId: z.uuid('Choose an account'),
        description: optionalText(300),
        debit: optionalAmount,
        credit: optionalAmount,
      }),
    )
    .min(1, 'Add the lines')
    .max(100),
});

export const voidEntrySchema = z.object({
  id: z.uuid(),
  reason: optionalText(200),
});

const subtypes = ACCOUNT_TYPES.flatMap((entry) => entry.subtypes) as [string, ...string[]];

export const saveAccountSchema = z
  .object({
    id: z.uuid().optional(),
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9.-]{1,12}$/, 'Up to 12 letters, digits, dots or dashes'),
    name: required(100, 'Name the account').refine((value) => value.length >= 2, 'Too short'),
    type: z.enum(['asset', 'liability', 'equity', 'income', 'expense']),
    subtype: z.enum(subtypes),
    isBank: z.boolean().optional().default(false),
    defaultTaxCodeId: optionalId,
    description: optionalText(500),
  })
  .refine(
    (value) =>
      ACCOUNT_TYPES.find((entry) => entry.type === value.type)?.subtypes.includes(
        value.subtype as never,
      ),
    { path: ['subtype'], message: 'That section does not belong to this type' },
  )
  .refine((value) => !value.isBank || value.type === 'asset' || value.type === 'liability', {
    path: ['isBank'],
    message: 'Only an asset or liability can be a bank account',
  });

export const archiveAccountSchema = z.object({ id: z.uuid(), archived: z.boolean() });

export const saveTaxCodeSchema = z.object({
  id: z.uuid().optional(),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,12}$/, 'Up to 12 letters, digits or dashes'),
  name: required(80, 'Name the tax code').refine((value) => value.length >= 2, 'Too short'),
  rate: z
    .string()
    .trim()
    .regex(/^\d{1,2}(\.\d{1,2})?$|^100(\.0{1,2})?$/, 'Use a percentage like 10'),
  kind: z.enum(['taxable', 'gst_free', 'input_taxed', 'export', 'capital', 'out_of_scope']),
  appliesTo: z.enum(['sales', 'purchases', 'both']),
});

export const archiveTaxCodeSchema = z.object({ id: z.uuid(), archived: z.boolean() });

export const booksSettingsSchema = z.object({
  financialYearStartMonth: z.coerce.number().int().min(1).max(12),
  lockDate: z
    .union([z.literal(''), z.null(), isoDate])
    .optional()
    .transform((value) => value || null),
  receiptsAccountId: z.uuid('Choose a bank account'),
  invoiceIncomeAccountId: z.uuid('Choose an income account'),
});

export const payPayslipSchema = z.object({
  payslipId: z.uuid(),
  bankAccountId: z.uuid('Choose a bank account'),
  date: isoDate,
});

export const BOOKS_REPORTS = [
  'trial-balance',
  'profit-and-loss',
  'balance-sheet',
  'account',
  'bas',
  'cash-flow',
  'aged-receivables',
  'aged-payables',
  'general-ledger',
  'gst-detail',
  'payroll-summary',
] as const;
export const exportReportSchema = z.object({
  report: z.enum(BOOKS_REPORTS),
  from: isoDate.optional(),
  to: isoDate,
  accountId: z.uuid().optional(),
});

/** Report and list filters arrive in the address bar; anything unusable falls back to defaults. */
export const reportParamsSchema = z.object({
  from: isoDate.optional().catch(undefined),
  to: isoDate.optional().catch(undefined),
  compare: z.enum(['none', 'previous']).optional().catch(undefined),
  view: z.enum(['plain', 'accountant']).optional().catch(undefined),
  /** Ageing by due date or by the document's date. */
  by: z.enum(['due', 'date']).optional().catch(undefined),
  basis: z.enum(['accrual', 'cash']).optional().catch(undefined),
});

export const ENTRY_KINDS = [
  'money_in',
  'money_out',
  'transfer',
  'journal',
  'opening_balance',
  'invoice',
  'invoice_payment',
  'credit_note',
  'bill',
  'bill_payment',
  'bill_credit',
  'payslip',
  'payslip_payment',
  'bas_settlement',
  'super_payment',
  'reversal',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const entryParamsSchema = z.object({
  kind: z.enum(ENTRY_KINDS).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
  from: isoDate.optional().catch(undefined),
  to: isoDate.optional().catch(undefined),
  cursor: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}_\d{1,9}$/)
    .optional()
    .catch(undefined),
});

export type SetupBooksInput = z.output<typeof setupBooksSchema>;
export type MoneyInput = z.output<typeof moneySchema>;
export type MoneyFormValues = z.input<typeof moneySchema>;
export type TransferInput = z.output<typeof transferSchema>;
export type TransferFormValues = z.input<typeof transferSchema>;
export type JournalInput = z.output<typeof journalSchema>;
export type JournalFormValues = z.input<typeof journalSchema>;
export type SaveAccountInput = z.output<typeof saveAccountSchema>;
export type AccountFormValues = z.input<typeof saveAccountSchema>;
export type SaveTaxCodeInput = z.output<typeof saveTaxCodeSchema>;
export type BooksSettingsInput = z.output<typeof booksSettingsSchema>;
export type BooksSettingsFormValues = z.input<typeof booksSettingsSchema>;
export type PayPayslipInput = z.output<typeof payPayslipSchema>;
export type ExportReportInput = z.output<typeof exportReportSchema>;

/** A supplier bill (ADR-062), typed like money out: lines across accounts and tax codes. */
export const billSchema = z
  .object({
    supplierName: required(160, 'Who is the bill from?'),
    supplierReference: optionalText(100),
    date: isoDate,
    dueDate: isoDate,
    amountsAre: z.enum(['inclusive', 'exclusive', 'no_tax']),
    notes: optionalText(1000),
    /** Saves even when it looks like a bill already entered. */
    allowDuplicate: z.boolean().optional().default(false),
    items: z
      .array(
        z.object({
          accountId: z.uuid('Choose an account'),
          description: optionalText(300),
          amount,
          taxCodeId: optionalId,
        }),
      )
      .min(1, 'Add at least one line')
      .max(50),
  })
  .refine((value) => value.dueDate >= value.date, {
    path: ['dueDate'],
    message: 'The due date is before the bill date',
  });

export const billPaymentSchema = z.object({
  date: isoDate,
  bankAccountId: z.uuid('Choose the account it was paid from'),
  payeeName: optionalText(160),
  reference: optionalText(100),
  allocations: z
    .array(z.object({ billId: z.uuid(), amount }))
    .min(1, 'Choose at least one bill')
    .max(100),
});

export const billCreditSchema = z.object({
  billId: z.uuid(),
  date: isoDate,
  /** Including GST, as on the supplier's credit note. */
  amount,
  reason: required(300, 'Say what the credit is for'),
  supplierReference: optionalText(100),
  accountId: z.uuid('Choose the account to credit'),
  taxCodeId: optionalId,
});

export const BILL_FILTERS = ['open', 'overdue', 'paid', 'void', 'all'] as const;
export type BillFilter = (typeof BILL_FILTERS)[number];
export const billParamsSchema = z.object({
  status: z.enum(BILL_FILTERS).optional().catch(undefined),
  q: z.string().trim().max(100).optional().catch(undefined),
});

export type BillInput = z.output<typeof billSchema>;
export type BillFormValues = z.input<typeof billSchema>;
export type BillPaymentInput = z.output<typeof billPaymentSchema>;
export type BillCreditInput = z.output<typeof billCreditSchema>;

/** GST and BAS settings (ADR-095). */
// Blank becomes null. A form sends its parsed values to the action, which parses them again, so
// null must parse too.
const rate = z.preprocess(
  (value) => value ?? '',
  z
    .string()
    .trim()
    .regex(/^(\d{1,3}(\.\d{1,2})?)?$/, 'Use a rate like 4.5')
    .refine((value) => value === '' || Number(value) <= 100, 'A rate is at most 100')
    .transform((value) => value || null),
);
const amountOrNone = z.preprocess(
  (value) => value ?? '',
  z
    .string()
    .trim()
    .regex(/^(\d{1,12}(\.\d{1,2})?)?$/, 'Use an amount like 1200.00')
    .transform((value) => value || null),
);

export const basSettingsSchema = z.object({
  gstRegistered: z.boolean(),
  gstFrequency: z.enum(['monthly', 'quarterly', 'annual']),
  gstBasis: z.enum(['accrual', 'cash']),
  reportingMethod: z.enum(['simpler', 'full']),
  paygWithholding: z.boolean(),
  /** Null: the usual (monthly with monthly GST, otherwise quarterly), ADR-101. */
  paygWithholdingFrequency: z
    .enum(['monthly', 'quarterly', ''])
    .nullable()
    .default(null)
    .transform((value) => value || null),
  paygInstalments: z.enum(['none', 'amount', 'rate']),
  paygInstalmentFrequency: z.enum(['monthly', 'quarterly']).default('quarterly'),
  instalmentAmount: amountOrNone,
  instalmentRate: rate,
  fuelTaxCredits: z.boolean(),
  wineEqualisationTax: z.boolean(),
  luxuryCarTax: z.boolean(),
  fbtInstalments: z.boolean(),
  lodgesThroughAgent: z.boolean(),
});
export type BasSettingsInput = z.output<typeof basSettingsSchema>;
export type BasSettingsFormValues = z.input<typeof basSettingsSchema>;

const PERIOD_KEY = /^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$/;
const periodKeySchema = z.string().regex(PERIOD_KEY, 'That period is not valid');
/** Dollars and cents as typed on the statement; blank is nothing. */
const statementAmount = (signed: boolean) =>
  z
    .string()
    .trim()
    .regex(
      signed ? /^(-?\d{1,12}(\.\d{1,2})?)?$/ : /^(\d{1,12}(\.\d{1,2})?)?$/,
      signed ? 'Use an amount like 120.00 or -120.00' : 'Use an amount like 120.00',
    )
    .optional()
    .transform((value) => value || '');

/** What the person types on a statement. Stored as text, worked in cents (bas.ts). */
export const basManualSchema = z.object({
  g7: statementAmount(true),
  g13: statementAmount(false),
  g15: statementAmount(false),
  g18: statementAmount(true),
  w1Other: statementAmount(false),
  w2Other: statementAmount(false),
  w3: statementAmount(false),
  w4: statementAmount(false),
  t1: statementAmount(false),
  t7: statementAmount(false),
  t8: statementAmount(false),
  t9: statementAmount(false),
  t2: rate,
  t3: rate,
  /** The form's reason codes for a variation, 21–27. */
  t4: z
    .union([z.literal(''), z.null(), z.enum(['21', '22', '23', '24', '25', '26', '27'])])
    .optional()
    .transform((value) => value || null),
  b5: statementAmount(false),
  c1: statementAmount(false),
  d1: statementAmount(false),
  e1: statementAmount(false),
  f1: statementAmount(false),
  a6: statementAmount(false),
  b6: statementAmount(false),
  a7: statementAmount(false),
  c7: statementAmount(false),
  d7: statementAmount(false),
});
export type BasManualValues = z.output<typeof basManualSchema>;

export const saveBasDraftSchema = z
  .object({
    periodKey: periodKeySchema,
    manual: basManualSchema,
    notes: optionalText(2000),
  })
  // The form: "if varying this amount, complete T8, T9, T4"; a varied rate (T3) needs T4 too.
  .superRefine((value, issue) => {
    const { t3, t4, t8, t9 } = value.manual;
    if ((t9 || t8) && !(t9 && t8)) {
      issue.addIssue({
        code: 'custom',
        path: ['manual', t9 ? 't8' : 't9'],
        message: 'Varying the instalment needs both T8 (estimated tax for the year) and T9',
      });
    }
    if ((t9 || t3) && !t4) {
      issue.addIssue({
        code: 'custom',
        path: ['manual', 't4'],
        message: 'Give the reason code for the variation (T4)',
      });
    }
  });
export type SaveBasDraftInput = z.output<typeof saveBasDraftSchema>;

export const lodgeBasSchema = z.object({
  periodKey: periodKeySchema,
  lodgedOn: isoDate,
  /** The ATO's receipt ID, and the Document ID printed on its activity statement. */
  atoReference: optionalText(60),
  atoDocumentId: optionalText(40),
  settle: z.boolean(),
  /** Label 9 as the person saw it: refused if the books changed since (whole dollars, signed). */
  expectedNet: z.string().regex(/^-?\d{1,12}$/),
  /** The warnings shown were read. */
  acknowledged: z.literal(true, { error: 'Confirm you have checked the figures' }),
});
export type LodgeBasInput = z.output<typeof lodgeBasSchema>;

export const voidBasSchema = z.object({
  id: z.uuid(),
  reason: required(300, 'Say why this lodgement is being voided').refine(
    (value) => value.length >= 3,
    'Say why this lodgement is being voided',
  ),
});
export type VoidBasInput = z.output<typeof voidBasSchema>;

/** A contractor for the taxable payments annual report (ADR-103). */
export const tparPayeeSchema = z.object({
  id: z.uuid().nullable(),
  /** Spaces collapsed, so it matches bills however they were typed (payeeKey in tpar.ts). */
  name: z
    .string()
    .trim()
    .min(1, 'Their name as it is on the bills')
    .max(200)
    .transform((value) => value.replace(/\s+/g, ' ')),
  abn: z
    .string()
    .transform((value) => value.replace(/\s/g, ''))
    .refine((value) => value === '' || isValidAbn(value), 'That ABN does not pass the ABN check')
    .transform((value) => value || null),
  addressLine1: optionalText(120),
  addressLine2: optionalText(120),
  suburb: optionalText(60),
  state: z
    .enum(['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT', 'OTH', ''])
    .transform((value) => value || null),
  postcode: z
    .string()
    .trim()
    .regex(/^(\d{4})?$/, 'Four digits')
    .transform((value) => value || null),
  phone: optionalText(20),
  reportable: z.boolean(),
});
export type TparPayeeInput = z.output<typeof tparPayeeSchema>;

export const tparExclusionSchema = z.object({
  source: z.enum(['bill', 'entry']),
  sourceId: z.uuid(),
  /** Null brings the payment back onto the report. */
  reason: z.string().trim().min(3).max(300).nullable(),
});
export type TparExclusionInput = z.output<typeof tparExclusionSchema>;

export const tparExportSchema = z.object({
  yearStart: z.iso.date().refine((value) => value.endsWith('-07-01')),
});

const fbtMoney = z
  .string()
  .trim()
  .regex(/^(\d{1,12}(\.\d{1,2})?)?$/, 'Use an amount like 45000.00');
const wholeDays = z.coerce.number().int().min(0).max(366);

/** A fringe benefit (ADR-104): the figures its taxable value is worked out from. */
export const fbtBenefitSchema = z
  .object({
    id: z.uuid().nullable(),
    fbtYear: z.coerce.number().int().min(2000).max(2100),
    recipient: z.string().trim().min(1, 'Who received it').max(160),
    category: z.enum([
      'car_statutory',
      'car_operating',
      'loan',
      'expense_payment',
      'housing',
      'living_away',
      'property',
      'residual',
      'board',
      'debt_waiver',
      'meal_entertainment',
      'car_parking',
    ]),
    description: z
      .string()
      .trim()
      .max(300)
      .transform((value) => value || null),
    gstCreditable: z.boolean(),
    employeeContribution: fbtMoney.transform((value) => value || '0'),
    baseValue: fbtMoney.optional(),
    daysAvailable: wholeDays.optional(),
    heldFourYears: z.boolean().optional(),
    operatingCosts: fbtMoney.optional(),
    businessUsePercent: z.coerce.number().min(0).max(100).optional(),
    loanBalance: fbtMoney.optional(),
    loanRate: z
      .string()
      .trim()
      .regex(/^(\d{1,2}(\.\d{1,2})?)?$/, 'A rate like 3.5')
      .optional(),
    loanDays: wholeDays.optional(),
    value: fbtMoney.optional(),
  })
  .superRefine((input, context) => {
    const need = (key: keyof typeof input, message: string) => {
      const value = input[key];
      if (value === undefined || value === '')
        context.addIssue({ code: 'custom', path: [key], message });
    };
    if (input.category === 'car_statutory') {
      need('baseValue', 'The car’s base value');
      need('daysAvailable', 'Days it was available for private use');
    } else if (input.category === 'car_operating') {
      need('operatingCosts', 'Total operating costs for the year');
      need('businessUsePercent', 'Business use percentage from the logbook');
    } else if (input.category === 'loan') {
      need('loanBalance', 'The loan balance');
      need('loanRate', 'The interest rate charged (0 if none)');
      need('loanDays', 'Days the loan ran in the year');
    } else {
      need('value', 'The taxable value');
    }
  });
export type FbtBenefitInput = z.output<typeof fbtBenefitSchema>;

export const fbtExportSchema = z.object({ fbtYear: z.number().int().min(2000).max(2100) });
