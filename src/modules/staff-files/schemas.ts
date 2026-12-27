import { z } from 'zod';

import { STAFF_DOCUMENT_TYPE_KEYS, staffDocumentType } from './catalog';

const optionalDate = z
  .union([z.literal(''), z.null(), z.iso.date('Use a valid date')])
  .optional()
  .transform((value) => value || null);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer`)
    .nullish()
    .transform((value) => value || null);

/** Null means the signed-in person's own staff record. */
const employeeId = z.uuid().nullable();

export const startStaffUploadSchema = z.object({
  employeeId,
  fileName: z.string().trim().min(1).max(300),
  sizeBytes: z.number().int().positive('That file is empty.'),
});

const datesInOrder = (value: { issuedOn: string | null; expiresOn: string | null }) =>
  !value.issuedOn || !value.expiresOn || value.expiresOn >= value.issuedOn;
const DATES_MESSAGE = { path: ['expiresOn'], message: 'This is before the issue date' };

export const saveStaffDocumentSchema = z
  .object({
    employeeId,
    documentType: z.enum(STAFF_DOCUMENT_TYPE_KEYS, { error: 'Choose what it is' }),
    title: optionalText(120),
    issuer: optionalText(120),
    issuedOn: optionalDate,
    expiresOn: optionalDate,
    file: z
      .object({ path: z.string().max(300), fileName: z.string().trim().min(1).max(300) })
      .nullable(),
    replacesId: z.uuid().nullable().default(null),
  })
  .refine(datesInOrder, DATES_MESSAGE)
  .refine((value) => !staffDocumentType(value.documentType).named || value.title, {
    path: ['title'],
    message: 'Give it a name',
  });

export const updateStaffDocumentSchema = z
  .object({
    id: z.uuid(),
    title: z.string().trim().min(1, 'Give it a name').max(120),
    issuer: optionalText(120),
    issuedOn: optionalDate,
    expiresOn: optionalDate,
  })
  .refine(datesInOrder, DATES_MESSAGE);

export const staffDocumentIdSchema = z.object({ id: z.uuid() });

export const addNoteSchema = z.object({
  employeeId: z.uuid(),
  body: z.string().trim().min(1, 'Write the note').max(4000, 'Use 4,000 characters or fewer'),
});

const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 09:00')
  .nullable();

export const saveAvailabilitySchema = z.object({
  employeeId: z.uuid(),
  days: z
    .array(
      z
        .object({
          weekday: z.number().int().min(1).max(7),
          kind: z.enum(['unknown', 'any', 'between', 'none']),
          from: clock,
          to: clock,
        })
        .refine((day) => day.kind !== 'between' || (day.from && day.to && day.from !== day.to), {
          message: 'Give a start and an end time',
        }),
    )
    .max(7)
    .refine((days) => new Set(days.map((day) => day.weekday)).size === days.length),
});

export type StartStaffUploadInput = z.output<typeof startStaffUploadSchema>;
export type SaveStaffDocumentInput = z.output<typeof saveStaffDocumentSchema>;
export type UpdateStaffDocumentInput = z.output<typeof updateStaffDocumentSchema>;
export type SaveAvailabilityInput = z.output<typeof saveAvailabilitySchema>;
export type AvailabilityDay = SaveAvailabilityInput['days'][number];
