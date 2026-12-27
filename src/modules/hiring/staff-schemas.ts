import { z } from 'zod';

import { isValidTaxFileNumber, normalizeDigits } from './identifiers';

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

export const STAFF_VIEWS = ['current', 'active', 'pending', 'ended', 'all'] as const;
export type StaffView = (typeof STAFF_VIEWS)[number];

export const staffFiltersSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  /** A department id, or "none" for people not in one. */
  department: z
    .union([z.literal('none'), z.uuid()])
    .optional()
    .catch(undefined),
  view: z.enum(STAFF_VIEWS).optional().catch(undefined),
});

export const PROFILE_SECTIONS = [
  'personal',
  'pay',
  'attendance',
  'leave',
  'payroll',
  'documents',
] as const;
export type ProfileSection = (typeof PROFILE_SECTIONS)[number];
export const DOCUMENT_TABS = ['contracts', 'files', 'qualifications', 'notes'] as const;
export type DocumentTab = (typeof DOCUMENT_TABS)[number];
export const profileParamsSchema = z.object({
  // Contracts had a section of their own before ADR-133; old links and emails still say so.
  section: z
    .preprocess((value) => (value === 'contract' ? 'documents' : value), z.enum(PROFILE_SECTIONS))
    .optional()
    .catch(undefined),
  tab: z.enum(DOCUMENT_TABS).optional().catch(undefined),
});

export const createDepartmentSchema = z.object({ name: required(60, 'Name the department') });
export const renameDepartmentSchema = z.object({
  id: z.uuid(),
  name: required(60, 'Name the department'),
});
export const departmentIdSchema = z.object({ id: z.uuid() });

export const assignDepartmentSchema = z.object({ employeeId: z.uuid(), departmentId: optionalId });

export const updateProfileSchema = z.object({
  id: z.uuid(),
  firstName: required(80, 'Enter their first name'),
  lastName: required(80, 'Enter their last name'),
  preferredName: optionalText(120),
  email: z.email('Enter a valid email address').max(200),
  phone: optionalText(40),
  dateOfBirth: z
    .union([z.literal(''), z.null(), isoDate])
    .optional()
    .transform((value) => value || null)
    .refine((value) => !value || value <= new Date().toISOString().slice(0, 10), {
      message: 'A date of birth cannot be in the future',
    }),
  address: optionalText(300),
  departmentId: optionalId,
  emergencyContactName: optionalText(120),
  emergencyContactRelationship: optionalText(60),
  emergencyContactPhone: optionalText(40),
});

export const linkLoginSchema = z.object({ employeeId: z.uuid(), userId: optionalId });

export const endEmploymentSchema = z.object({
  id: z.uuid(),
  endedOn: isoDate,
  reason: optionalText(300),
  /** Why employment ended, as Single Touch Payroll reports it (ADR-097). */
  cessationType: z.enum(['V', 'I', 'D', 'R', 'F', 'C', 'T'], {
    error: 'Choose why their employment ended',
  }),
});

const blankToNull = <T extends z.ZodType>(schema: T) =>
  z
    .union([z.literal(''), z.null(), schema])
    .optional()
    .transform((value) => (value === '' || value == null ? null : (value as z.output<T>)));

/** What Single Touch Payroll needs about a person beyond their contract (ADR-097). */
export const employeeStpSchema = z
  .object({
    id: z.uuid(),
    addressLine1: optionalText(200),
    addressLine2: optionalText(200),
    addressSuburb: optionalText(100),
    addressState: blankToNull(z.enum(['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT', 'OTH'])),
    addressPostcode: blankToNull(
      z
        .string()
        .trim()
        .regex(/^[0-9A-Za-z -]{3,10}$/, 'Use a postcode'),
    ),
    addressCountry: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, 'Two letters, like AU')
      .default('AU'),
    employmentBasis: blankToNull(z.enum(['F', 'P', 'C', 'L', 'V', 'D', 'N'])),
    incomeType: z.enum(['SAW', 'CHP', 'IAA', 'WHM', 'SWP', 'FEI', 'JPD', 'VOL', 'LAB', 'OSP']),
    incomeCountry: blankToNull(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{2}$/, 'Two letters'),
    ),
    taxTreatmentCode: blankToNull(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[RAHSWFNDV][A-Z][SX][A-Z0-9]{3}$/, 'Six characters, like RTXXXX'),
    ),
  })
  .superRefine((value, issue) => {
    if (['WHM', 'FEI', 'IAA'].includes(value.incomeType) && !value.incomeCountry) {
      issue.addIssue({
        code: 'custom',
        path: ['incomeCountry'],
        message: 'This income type needs a country',
      });
    }
    if (value.addressCountry === 'AU' && value.addressState === 'OTH') {
      issue.addIssue({ code: 'custom', path: ['addressState'], message: 'Choose the state' });
    }
  });
export type EmployeeStpInput = z.output<typeof employeeStpSchema>;
export type EmployeeStpValues = z.input<typeof employeeStpSchema>;

/** The person's nine-digit tax file number, checked with the ATO's own check digit rule. */
export const taxFileNumberSchema = z.object({
  id: z.uuid(),
  taxFileNumber: z
    .string()
    .trim()
    .min(1, 'Enter the tax file number')
    .transform(normalizeDigits)
    .refine(isValidTaxFileNumber, 'That is not a valid tax file number'),
});
export type TaxFileNumberInput = z.output<typeof taxFileNumberSchema>;

export type StaffFilters = z.output<typeof staffFiltersSchema>;
export type ProfileFormValues = z.input<typeof updateProfileSchema>;
export type UpdateProfileInput = z.output<typeof updateProfileSchema>;
export type EndEmploymentInput = z.output<typeof endEmploymentSchema>;
