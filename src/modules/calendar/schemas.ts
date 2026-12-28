import { z } from 'zod';

import { daysBetweenDates } from '@/lib/dates';

export const ENTRY_KINDS = [
  'event',
  'reminder',
  'note',
  'meeting',
  'birthday',
  'deadline',
  'other',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** A reminder or a note belongs to one day, at one time or none: it never starts and finishes. */
export const isMoment = (kind: EntryKind) => kind === 'reminder' || kind === 'note';

export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
  event: 'Event',
  meeting: 'Meeting',
  birthday: 'Birthday',
  deadline: 'Deadline',
  reminder: 'Reminder',
  note: 'Note',
  other: 'Other date',
};

export const REPEATS = ['none', 'weekly', 'fortnightly', 'monthly', 'yearly'] as const;
export type Repeats = (typeof REPEATS)[number];

export const REPEAT_LABELS: Record<Repeats, string> = {
  none: 'Does not repeat',
  weekly: 'Every week',
  fortnightly: 'Every two weeks',
  monthly: 'Every month',
  yearly: 'Every year',
};

/** The fewest days between two repeats: an entry has to finish before its next one starts. */
const REPEAT_DAYS: Record<Exclude<Repeats, 'none'>, number> = {
  weekly: 7,
  fortnightly: 14,
  monthly: 28,
  yearly: 365,
};

export const AUDIENCES = ['me', 'people', 'roles', 'everyone'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Sharing with a role or everyone puts a date in front of people who did not ask for it. */
export const isBroadAudience = (audience: Audience) =>
  audience === 'roles' || audience === 'everyone';

function isRealDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date')
  .refine(isRealDate, 'Choose a date')
  .refine((value) => value >= '1900-01-01' && value <= '2200-12-31', 'Choose a nearer date');
const optionalDate = z
  .union([calendarDate, z.literal('')])
  .nullish()
  .transform((value) => value || null);
const optionalTime = z
  .union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time'), z.literal('')])
  .nullish()
  .transform((value) => value || null);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer`)
    .nullish()
    .transform((value) => value || null);

export const calendarEntrySchema = z
  .object({
    id: z.uuid().nullish(),
    title: z.string().trim().min(1, 'Enter a title').max(160, 'Use 160 characters or fewer'),
    kind: z.enum(ENTRY_KINDS),
    allDay: z.boolean(),
    startsOn: calendarDate,
    endsOn: calendarDate,
    startTime: optionalTime,
    endTime: optionalTime,
    repeats: z.enum(REPEATS),
    repeatsUntil: optionalDate,
    location: optionalText(200),
    note: optionalText(2000),
    audience: z.enum(AUDIENCES),
    userIds: z.array(z.uuid()).max(200, 'Choose up to 200 people'),
    roleIds: z.array(z.uuid()).max(50),
  })
  .transform((value) =>
    isMoment(value.kind)
      ? {
          ...value,
          endsOn: value.startsOn,
          allDay: !value.startTime,
          endTime: value.startTime,
          location: null,
        }
      : value,
  )
  .superRefine((value, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    const span = daysBetweenDates(value.startsOn, value.endsOn);
    if (span < 0) issue('endsOn', 'The last day cannot be before the first day');
    if (span > 366) issue('endsOn', 'A date can cover up to a year');
    if (!value.allDay && !isMoment(value.kind)) {
      if (!value.startTime) issue('startTime', 'Choose a start time');
      if (!value.endTime) issue('endTime', 'Choose a finish time');
      if (value.startTime && value.endTime && span === 0 && value.endTime <= value.startTime) {
        issue('endTime', 'The finish has to be after the start');
      }
    }
    if (value.repeats !== 'none') {
      if (span >= REPEAT_DAYS[value.repeats]) {
        issue('repeats', 'It has to finish before it repeats');
      }
      if (value.repeatsUntil && value.repeatsUntil < value.startsOn) {
        issue('repeatsUntil', 'Choose a day after it starts');
      }
    }
    if (value.audience === 'people' && value.userIds.length === 0) {
      issue('userIds', 'Choose at least one person');
    }
    if (value.audience === 'roles' && value.roleIds.length === 0) {
      issue('roleIds', 'Choose at least one role');
    }
  });

export type CalendarEntryInput = z.output<typeof calendarEntrySchema>;
export type CalendarEntryValues = z.input<typeof calendarEntrySchema>;

export const calendarEntryIdSchema = z.object({ id: z.uuid() });

export const calendarParamsSchema = z.object({
  month: z
    .string()
    .regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
  day: calendarDate.optional().catch(undefined),
  view: z.enum(['month', 'list']).optional().catch(undefined),
});
