import { z } from 'zod';

import { EMPLOYMENT_TYPES } from './compliance';
import { CLAUSE_KEYS, EXTRA_MAX, FIELD_KEYS, FIELD_MAX } from './contract-fields';
import {
  isValidBankAccount,
  isValidBsb,
  isValidTaxFileNumber,
  normalizeDigits,
} from './identifiers';

const isoDate = z.iso.date('Use a valid date');
const money = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Use an amount like 32.50');
const text = (max: number, message = 'Fill this in to continue') =>
  z.string().trim().min(1, message).max(max);
/** Optional text that survives being validated twice: once by the form, again by the action. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const optionalWith = <T extends z.ZodType>(schema: T) =>
  z
    .union([z.literal(''), z.null(), schema])
    .optional()
    .transform((value) => (value === '' || value == null ? null : (value as z.output<T>)));

export const createHireSchema = z.object({
  firstName: text(80, 'Enter their first name'),
  lastName: text(80, 'Enter their last name'),
  email: z.email('Enter a valid email address').max(200),
  phone: optionalText(40),
  /** Decides which junior rate, if any, can be used (ADR-137). */
  dateOfBirth: optionalWith(isoDate),
  employmentType: z.enum(EMPLOYMENT_TYPES),
  positionTitle: text(120, 'Enter the position'),
  startDate: isoDate,
  endDate: optionalWith(isoDate),
  hoursPerWeek: optionalWith(
    z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Use hours like 38 or 22.5'),
  ),
  payBasis: z.enum(['hourly', 'annual']),
  payRate: money,
  awardCode: optionalText(20),
  awardName: optionalText(200),
  classification: optionalText(200),
  classificationRef: optionalText(40),
  /** Hourly minimum typed by the admin; ignored when the pay database supplies one. */
  minimumRate: optionalWith(money),
  belowMinimumReason: optionalText(300),
  contractorAbn: optionalText(20),
  probationMonths: optionalWith(z.coerce.number().int().min(1).max(12)),
  /** The role their login gets when they accept the offer; blank for no login (ADR-048). */
  loginRoleId: z
    .union([z.uuid(), z.literal('')])
    .nullish()
    .transform((value) => value || null),
  /** Set when this is a staff profile for someone who already has a login here. */
  memberId: z
    .union([z.uuid(), z.literal('')])
    .nullish()
    .transform((value) => value || null),
});

/** A change to someone's pay conditions (ADR-135): the same terms as a hire, without the person. */
export const payChangeSchema = createHireSchema
  .omit({
    firstName: true,
    lastName: true,
    email: true,
    phone: true,
    dateOfBirth: true,
    loginRoleId: true,
    memberId: true,
    probationMonths: true,
  })
  .extend({ employeeId: z.uuid(), changeReason: text(300, 'Say why the conditions change') });

export const signPayChangeSchema = z.object({
  id: z.uuid(),
  fullName: text(170, 'Type your full name to sign'),
});

const fieldText = z.string().trim().max(FIELD_MAX, `Keep this under ${FIELD_MAX} characters`);
/** What fills a contract's placeholders. Anything required may still be blank until it is sent. */
export const contractDetailsSchema = z.object({
  id: z.uuid(),
  details: z.object({
    fields: z.partialRecord(z.enum(FIELD_KEYS), fieldText),
    clauses: z
      .array(z.enum(CLAUSE_KEYS))
      .max(CLAUSE_KEYS.length)
      .transform((keys) => [...new Set(keys)]),
    extra: z
      .array(
        z.object({
          heading: text(80, 'Give this term a heading'),
          text: text(FIELD_MAX, 'Write the term'),
        }),
      )
      .max(EXTRA_MAX),
  }),
});

export const contractIdSchema = z.object({ id: z.uuid() });
export const employeeIdSchema = z.object({ id: z.uuid() });

/** The award level an admin confirms for someone whose contract has none to look rates up by. */
export const awardLevelSchema = z.object({
  employeeId: z.uuid(),
  awardCode: z.string().regex(/^MA\d{6}$/, 'Choose their award'),
  classificationRef: text(40, 'Choose their award level'),
});
export type AwardLevelInput = z.infer<typeof awardLevelSchema>;

export const awardSearchSchema = z.object({ name: z.string().trim().min(3).max(80) });
/** The day the rates are for: a start date once one is typed. */
const ratesOn = optionalWith(isoDate);
export const classificationListSchema = z.object({
  awardCode: z.string().trim().min(3).max(20),
  on: ratesOn,
});
export const awardRatesSchema = z.object({
  awardCode: z.string().trim().min(3).max(20),
  classificationRef: z.string().trim().min(1).max(40),
  employmentType: z.enum(['full_time', 'part_time', 'casual', 'fixed_term']),
  on: ratesOn,
});

const token = z.string().regex(/^[A-Za-z0-9_-]{40,50}$/);

export const acceptOfferSchema = z.object({
  token,
  fullName: text(170, 'Type your full name to accept'),
  readContract: z.literal(true, 'Confirm you have read the contract'),
  readStatements: z.literal(true, 'Confirm you have received the statements'),
});

export const declineOfferSchema = z.object({ token });

/** A yes/no select from the form, or the boolean it becomes when validated a second time. */
const yesNo = z
  .union([z.boolean(), z.enum(['yes', 'no'])])
  .transform((value) => value === true || value === 'yes');

export const payrollDetailsSchema = z.object({
  token,
  /** Blank is allowed: someone may not have a tax file number yet. */
  taxFileNumber: z
    .string()
    .trim()
    .transform(normalizeDigits)
    .refine(
      (value) => value === '' || isValidTaxFileNumber(value),
      'That is not a valid tax file number',
    ),
  taxResident: yesNo,
  claimsTaxFreeThreshold: yesNo,
  hasStudyLoan: yesNo,
  bankAccountName: text(120, 'Enter the name on the account'),
  bankBsb: z.string().trim().transform(normalizeDigits).refine(isValidBsb, 'A BSB has six digits'),
  bankAccount: z
    .string()
    .trim()
    .transform(normalizeDigits)
    .refine(isValidBankAccount, 'Enter the account number, digits only'),
  superFundName: text(160, 'Enter your super fund, or your employer’s default'),
  superFundUsi: optionalText(40),
  superMemberNumber: optionalText(40),
});

export type HireFormValues = z.input<typeof createHireSchema>;
export type CreateHireInput = z.output<typeof createHireSchema>;
export type PayChangeInput = z.output<typeof payChangeSchema>;
export type AcceptOfferInput = z.output<typeof acceptOfferSchema>;
export type PayrollFormValues = z.input<typeof payrollDetailsSchema>;
export type PayrollDetailsInput = z.output<typeof payrollDetailsSchema>;
