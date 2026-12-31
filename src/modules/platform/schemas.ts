import { z } from 'zod';

import { tradingWeekSchema } from '@/modules/trading-hours/schemas';

import { YOUNGEST_USER_AGE } from '@/lib/age';
import { formatAbn } from '@/lib/abn';
import { BUSINESS_TYPES, FEATURE_KEYS, withPrerequisites } from '@/lib/features';
import { isValidAbn } from '@/modules/hiring/identifiers';

const features = z
  .array(z.enum(FEATURE_KEYS))
  .default([])
  // A sub-module is never saved without what it needs (ADR-118); the console ticks those too.
  .transform((keys) => withPrerequisites(keys));

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

/*
 * Who a business is (ADR-047). Recorded by the platform owner when onboarding it and changed only
 * from the platform console; the business's own admin sees these but cannot edit them.
 */
const identity = {
  companyName: z.string().trim().min(2, 'Enter the business name').max(120),
  /** The registered name, when it differs from the name the business trades under. */
  legalName: optionalText(120),
  /** Stored with single spaces in the usual 2-3-3-3 grouping so it prints the same everywhere. */
  businessNumber: z
    .string()
    .trim()
    .refine(isValidAbn, 'Enter a valid 11-digit ABN')
    .transform(formatAbn),
  primaryContactName: z.string().trim().min(2, 'Enter the primary contact’s name').max(120),
  primaryContactEmail: z.email('Enter a valid email address').max(200),
  primaryContactPhone: z
    .string()
    .trim()
    .min(6, 'Enter the primary contact’s phone number')
    .max(40)
    .regex(/^[0-9+()\s-]+$/, 'Use digits, spaces, + ( ) and - only'),
};

/** What to look for on the Australian Business Register: an ABN, an ACN or a name (ADR-150). */
export const registerQuerySchema = z.object({
  query: z.string().trim().min(2, 'Type an ABN, an ACN or a name').max(200),
});

export const businessIdentitySchema = z.object({ tenantId: z.uuid(), ...identity });
export type BusinessIdentityInput = z.output<typeof businessIdentitySchema>;

/** How old people must be to use the business's workspace (ADR-131). */
const minimumUserAge = z
  .string()
  .trim()
  .regex(/^\d{1,3}$/, 'Enter an age in whole years')
  .transform(Number)
  .pipe(
    z
      .number()
      .min(YOUNGEST_USER_AGE, `Nobody under ${YOUNGEST_USER_AGE} may use Meroidea`)
      .max(99, 'At most 99'),
  );

const coordinate = (limit: number, label: string) =>
  z
    .string()
    .trim()
    .regex(/^-?\d{1,3}(\.\d{1,6})?$/, `Enter the ${label} as a decimal number, such as -33.868820`)
    .refine((value) => Math.abs(Number(value)) <= limit, `The ${label} is out of range`);

const location = {
  latitude: z.union([coordinate(90, 'latitude'), z.literal('')]),
  longitude: z.union([coordinate(180, 'longitude'), z.literal('')]),
  radiusMetres: z.coerce
    .number('Enter the radius in metres')
    .int('Use whole metres')
    .min(5, 'At least 5 metres')
    .max(1000, 'At most 1000 metres'),
};

const bothOrNeither = {
  check: (value: { latitude: string; longitude: string }) =>
    (value.latitude === '') === (value.longitude === ''),
  issue: {
    path: ['longitude'],
    message: 'Enter both the latitude and the longitude, or leave both empty',
  },
};

export const createBusinessSchema = z
  .object({
    ...identity,
    businessType: z.enum(BUSINESS_TYPES.map((type) => type.key)),
    adminName: z.string().trim().min(2, 'Enter the admin’s name').max(120),
    adminEmail: z.email('Enter a valid email address').max(200),
    minimumUserAge: minimumUserAge.default(YOUNGEST_USER_AGE),
    features,
    latitude: location.latitude.default(''),
    longitude: location.longitude.default(''),
    radiusMetres: location.radiusMetres.default(10),
    /** When the business trades (ADR-076); its admin can change them later in Settings. */
    tradingHours: tradingWeekSchema.optional(),
  })
  .refine(bothOrNeither.check, bothOrNeither.issue);

export type CreateBusinessInput = z.output<typeof createBusinessSchema>;

export const setFeaturesSchema = z.object({ tenantId: z.uuid(), features });
export const setStatusSchema = z.object({
  tenantId: z.uuid(),
  status: z.enum(['active', 'suspended']),
});
export const tenantIdSchema = z.object({ tenantId: z.uuid() });

/** Deleting a business: the platform owner types its name exactly to confirm (ADR-056). */
export const deleteBusinessSchema = z.object({
  tenantId: z.uuid(),
  confirmName: z.string().trim().min(1, 'Type the business’s name to confirm').max(200),
});
export type DeleteBusinessInput = z.output<typeof deleteBusinessSchema>;

/** Where a business is, for location-locked clocking. Both blank clears it. */
export const setLocationSchema = z
  .object({ tenantId: z.uuid(), ...location })
  .refine(bothOrNeither.check, bothOrNeither.issue);
export type SetLocationInput = z.output<typeof setLocationSchema>;

/** How many logins a business may hold (ADR-113); empty means no limit. */
export const setSeatLimitSchema = z.object({
  tenantId: z.uuid(),
  seatLimit: z
    .union([
      z.literal(''),
      z.coerce.number().int('Use a whole number').min(1, 'At least 1').max(10_000),
    ])
    .transform((value) => (value === '' ? null : value)),
});
export type SetSeatLimitInput = z.output<typeof setSeatLimitSchema>;

export const setMinimumAgeSchema = z.object({ tenantId: z.uuid(), minimumUserAge });
export type SetMinimumAgeInput = z.output<typeof setMinimumAgeSchema>;

/** One person in one business, whose date of birth is to be asked for again. */
export const clearBirthDateSchema = z.object({ tenantId: z.uuid(), userId: z.uuid() });
export type ClearBirthDateInput = z.output<typeof clearBirthDateSchema>;

/** A new version of the service agreement. Published versions are never edited. */
export const publishAgreementSchema = z.object({
  title: z.string().trim().min(3, 'Give the agreement a title').max(120),
  body: z
    .string()
    .trim()
    .min(200, 'The agreement looks too short. Paste its full wording.')
    .max(100_000, 'The agreement is too long'),
});
export type PublishAgreementInput = z.output<typeof publishAgreementSchema>;

/** What the business's admin types to accept the agreement on its one-time page. */
export const acceptAgreementSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{40,50}$/),
  fullName: z.string().trim().min(2, 'Type your full name').max(120),
  agree: z.literal(true, 'Tick the box to confirm you accept'),
});
export type AcceptAgreementInput = z.output<typeof acceptAgreementSchema>;
