import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantMemberships, tenants } from './tenancy';

/**
 * A date someone put on the calendar (ADR-141): a meeting, an event, a birthday. Shifts, leave,
 * tasks and staff birthdays are read from where they already live and never copied here.
 */
export const calendarEntries = pgTable(
  'calendar_entries',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** Who added it. It stays theirs; never granted for update. */
    ownerUserId: uuid().notNull(),
    title: text().notNull(),
    /** event, meeting, birthday, deadline, reminder, note or other. */
    kind: text().notNull().default('event'),
    /** The first and last calendar day, as the business sees them. */
    startsOn: date({ mode: 'string' }).notNull(),
    endsOn: date({ mode: 'string' }).notNull(),
    allDay: boolean().notNull().default(true),
    /** Set only when it is not all day. A reminder or note has one time, so both are the same. */
    startsAt: timestamp({ withTimezone: true }),
    endsAt: timestamp({ withTimezone: true }),
    /** none, weekly, fortnightly, monthly or yearly. */
    repeats: text().notNull().default('none'),
    /** The last day a repeat may start on; null repeats without end. */
    repeatsUntil: date({ mode: 'string' }),
    location: text(),
    note: text(),
    /** me, people, roles or everyone. */
    audience: text().notNull().default('me'),
    /** For `people` and `roles`; a trigger checks that each belongs to the business. */
    audienceUserIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    audienceRoleIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    updatedBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.tenantId, table.ownerUserId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.userId],
      name: 'calendar_entries_owner_fk',
    }),
    index('calendar_entries_dates_idx')
      .on(table.tenantId, table.startsOn)
      .where(sql`${table.deletedAt} is null`),
    // For the sweep that raises reminders every five minutes.
    index('calendar_entries_reminders_idx')
      .on(table.startsOn)
      .where(sql`${table.kind} = 'reminder' and ${table.deletedAt} is null`),
    check('calendar_entries_title', sql`char_length(${table.title}) between 1 and 160`),
    check(
      'calendar_entries_kind',
      sql`${table.kind} in ('event', 'meeting', 'birthday', 'deadline', 'reminder', 'note', 'other')`,
    ),
    check(
      'calendar_entries_days',
      sql`${table.endsOn} >= ${table.startsOn} and ${table.endsOn} - ${table.startsOn} <= 366`,
    ),
    check(
      'calendar_entries_times',
      sql`case when ${table.allDay} then ${table.startsAt} is null and ${table.endsAt} is null
        else ${table.startsAt} is not null and ${table.endsAt} is not null and (${table.endsAt} > ${table.startsAt}
          or (${table.kind} in ('reminder', 'note') and ${table.endsAt} = ${table.startsAt})) end`,
    ),
    check(
      'calendar_entries_repeats',
      sql`${table.repeats} in ('none', 'weekly', 'fortnightly', 'monthly', 'yearly')
        and (${table.repeatsUntil} is null or (${table.repeats} <> 'none' and ${table.repeatsUntil} >= ${table.startsOn}))`,
    ),
    check(
      'calendar_entries_audience',
      sql`${table.audience} in ('me', 'people', 'roles', 'everyone')
        and (cardinality(${table.audienceUserIds}) between 1 and 200) = (${table.audience} = 'people')
        and (cardinality(${table.audienceRoleIds}) between 1 and 50) = (${table.audience} = 'roles')
        and (${table.audience} = 'people' or cardinality(${table.audienceUserIds}) = 0)
        and (${table.audience} = 'roles' or cardinality(${table.audienceRoleIds}) = 0)`,
    ),
  ],
);
