import type { Audience, EntryKind, Repeats } from './schemas';

/** What a calendar item is shown and filtered as. */
export const CALENDAR_GROUPS = [
  { key: 'event', label: 'Events' },
  { key: 'meeting', label: 'Meetings' },
  { key: 'birthday', label: 'Birthdays' },
  { key: 'deadline', label: 'Deadlines' },
  { key: 'other', label: 'Other dates' },
  { key: 'holiday', label: 'Public holidays' },
  { key: 'shift', label: 'My shifts' },
  { key: 'leave', label: 'Time off' },
  { key: 'task', label: 'My tasks' },
  { key: 'project', label: 'Projects due' },
] as const;
export type CalendarGroup = (typeof CALENDAR_GROUPS)[number]['key'];

export const groupOfKind = (kind: EntryKind): CalendarGroup =>
  kind === 'reminder' ? 'other' : kind;

/** One thing on one stretch of days. Built from calendar entries and from other areas' dates. */
export type CalendarItem = {
  key: string;
  group: CalendarGroup;
  title: string;
  startsOn: string;
  endsOn: string;
  /** Null for the whole day. */
  time: { start: string; end: string } | null;
  /** The calendar entry behind it, when it is one. */
  entryId?: string;
  /** Where the thing itself lives, for everything else. */
  href?: string;
};

/** A calendar entry as the person looking may see it. */
export type CalendarEntry = {
  id: string;
  title: string;
  kind: EntryKind;
  allDay: boolean;
  startsOn: string;
  endsOn: string;
  startTime: string | null;
  endTime: string | null;
  repeats: Repeats;
  repeatsUntil: string | null;
  location: string | null;
  note: string | null;
  audience: Audience;
  userIds: string[];
  roleIds: string[];
  ownerName: string;
  isMine: boolean;
  /** "Only you", "Ana Lee and Sam Hall", "Manager", "Everyone". */
  sharedWith: string;
  canEdit: boolean;
  canDelete: boolean;
};
