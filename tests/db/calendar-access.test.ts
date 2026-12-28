import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { calendarEntries } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { FEATURE_KEYS } from '@/lib/features';
import { deleteCalendarEntry, saveCalendarEntry } from '@/modules/calendar/entries-service';
import {
  listShareOptions,
  listTodayOnCalendar,
  loadCalendar,
} from '@/modules/calendar/entries-query';
import { calendarFeedFor } from '@/modules/calendar/public';
import { calendarEntrySchema } from '@/modules/calendar/schemas';
import { createCalendarFeed } from '@/modules/calendar/service';
import { addDaysToDate, instantToZoned, zonedToday } from '@/lib/dates';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// The calendar (ADR-141): who sees which date, who may change it, and what other areas show.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const FROM = '2031-05-01';
const TO = '2031-05-31';

let alphaTenant: string;
let betaTenant: string;
let alphaUsers: string[];
let betaUsers: string[];
let owner: TenantContext;
let manager: TenantContext;
let alex: TenantContext;
let blair: TenantContext;
let betaOwner: TenantContext;
let roleIds: Record<string, string>;

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'OK',
    (error: unknown) => (error instanceof AppError ? error.code : String(error)),
  );
const pgCode = (promise: Promise<unknown>) =>
  promise.then(
    () => 'OK',
    (error: { cause?: { code?: string } }) => error.cause?.code ?? 'unknown',
  );

const entry = (change: object = {}) =>
  calendarEntrySchema.parse({
    title: 'A date',
    kind: 'event',
    allDay: true,
    startsOn: '2031-05-10',
    endsOn: '2031-05-10',
    repeats: 'none',
    audience: 'me',
    userIds: [],
    roleIds: [],
    ...change,
  });
const titles = async (ctx: TenantContext, from = FROM, to = TO) =>
  (await loadCalendar(ctx, from, to)).items.map((item) => item.title);
const noticesOf = async (userId: string) =>
  (await adminDb().execute(sql`
    select type, title from notifications
    where user_id = ${userId} and type like 'calendar_%' order by created_at`)) as unknown as {
    type: string;
    title: string;
  }[];

beforeAll(async () => {
  const [alpha, beta] = await Promise.all([
    createWorkspace(`Calendar Alpha ${stamp}`, mail('cal-alpha')),
    createWorkspace(`Calendar Beta ${stamp}`, mail('cal-beta')),
  ]);
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  const managerId = await addMember(alphaTenant, mail('cal-morgan'), 'Morgan Lead', 'manager');
  const alexId = await addMember(alphaTenant, mail('cal-alex'), 'Alex Ames', 'member');
  const blairId = await addMember(alphaTenant, mail('cal-blair'), 'Blair Bond', 'member');
  alphaUsers = [alpha.ownerId, managerId, alexId, blairId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  manager = await contextFor(managerId, alphaTenant);
  alex = await contextFor(alexId, alphaTenant);
  blair = await contextFor(blairId, alphaTenant);
  betaOwner = await contextFor(beta.ownerId, betaTenant);
  const roles = (await adminDb().execute(
    sql`select key, id from roles where tenant_id = ${alphaTenant}`,
  )) as unknown as { key: string; id: string }[];
  roleIds = Object.fromEntries(roles.map((role) => [role.key, role.id]));
});

afterAll(async () => {
  await destroyWorkspace(alphaTenant, alphaUsers);
  await destroyWorkspace(betaTenant, betaUsers);
});

describe('who sees a date', () => {
  it('keeps a private date from everyone else, the Admin included', async () => {
    await saveCalendarEntry(alex, entry({ title: 'Private dentist', note: 'Sore tooth' }));
    expect(await titles(alex)).toContain('Private dentist');
    for (const ctx of [owner, manager, blair, betaOwner]) {
      expect(await titles(ctx)).not.toContain('Private dentist');
    }
    // Straight from the table too, whatever the app asks for.
    const seen = await withRls(owner, (tx) => tx.select().from(calendarEntries));
    expect(seen.map((row) => row.title)).not.toContain('Private dentist');
  });

  it('says nothing about a private date in the audit log', async () => {
    const rows = (await adminDb().execute(sql`
      select changes, context from audit_logs
      where tenant_id = ${alphaTenant} and entity_type = 'calendar_entry'`)) as unknown as object[];
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toMatch(/dentist|tooth/);
  });

  it('shows a date shared with chosen people to them alone, and tells them', async () => {
    const { id } = await saveCalendarEntry(
      alex,
      entry({
        title: 'Handover chat',
        kind: 'meeting',
        audience: 'people',
        userIds: [blair.userId],
      }),
    );
    expect(await titles(blair)).toContain('Handover chat');
    expect(await titles(manager)).not.toContain('Handover chat');
    expect(await titles(owner)).not.toContain('Handover chat');
    expect((await noticesOf(blair.userId)).map((row) => row.title)).toEqual([
      'Alex Ames added you to Handover chat',
    ]);

    // Someone it is shared with reads it; they cannot change or remove it.
    const change = entry({ title: 'Hijacked', audience: 'people', userIds: [blair.userId] });
    expect(await code(saveCalendarEntry(blair, { ...change, id }))).toBe('FORBIDDEN');
    expect(await code(deleteCalendarEntry(blair, id))).toBe('FORBIDDEN');
    expect(await code(deleteCalendarEntry(manager, id))).toBe('NOT_FOUND');
    const touched = await withRls(blair, (tx) =>
      tx.update(calendarEntries).set({ title: 'Hijacked' }).returning({ id: calendarEntries.id }),
    );
    expect(touched.map((row) => row.id)).not.toContain(id);

    // Moving it tells them once more; renaming it does not.
    const kept = { kind: 'meeting', audience: 'people', userIds: [blair.userId] };
    await saveCalendarEntry(alex, { ...entry({ ...kept, title: 'Handover' }), id });
    await saveCalendarEntry(alex, {
      ...entry({ ...kept, title: 'Handover', startsOn: '2031-05-12', endsOn: '2031-05-12' }),
      id,
    });
    await deleteCalendarEntry(alex, id);
    expect((await noticesOf(blair.userId)).map((row) => row.title)).toEqual([
      'Alex Ames added you to Handover chat',
      'Handover has moved',
      'Handover was taken off the calendar',
    ]);
    expect(await titles(blair)).not.toContain('Handover');
  });

  it('shows a date shared with a role to that role, and to whoever manages the calendar', async () => {
    await saveCalendarEntry(
      owner,
      entry({ title: 'Managers only', audience: 'roles', roleIds: [roleIds.manager] }),
    );
    expect(await titles(manager)).toContain('Managers only');
    expect(await titles(alex)).not.toContain('Managers only');
  });

  it('never crosses from one business to another', async () => {
    await saveCalendarEntry(owner, entry({ title: 'Alpha party', audience: 'everyone' }));
    expect(await titles(alex)).toContain('Alpha party');
    expect(await titles(betaOwner)).not.toContain('Alpha party');
    expect(await withRls(betaOwner, (tx) => tx.select().from(calendarEntries))).toEqual([]);
  });
});

describe('who may share and change', () => {
  it('lets Staff share with people, but not with a role or everyone', async () => {
    for (const change of [
      { audience: 'everyone' },
      { audience: 'roles', roleIds: [roleIds.member] },
    ]) {
      expect(await code(saveCalendarEntry(alex, entry(change)))).toBe('FORBIDDEN');
    }
    // The database refuses it as well.
    expect(
      await pgCode(
        withRls(alex, (tx) =>
          tx.insert(calendarEntries).values({
            tenantId: alphaTenant,
            ownerUserId: alex.userId,
            title: 'Sneaky',
            startsOn: '2031-05-10',
            endsOn: '2031-05-10',
            audience: 'everyone',
          }),
        ),
      ),
    ).toBe('42501');
  });

  it('never lets anyone add a date in another person’s name', async () => {
    expect(
      await pgCode(
        withRls(owner, (tx) =>
          tx.insert(calendarEntries).values({
            tenantId: alphaTenant,
            ownerUserId: alex.userId,
            title: 'Not mine',
            startsOn: '2031-05-10',
            endsOn: '2031-05-10',
          }),
        ),
      ),
    ).toBe('42501');
  });

  it('lets a manager change a shared date someone else added, but not hide it', async () => {
    const { id } = await saveCalendarEntry(owner, entry({ title: 'Audit', audience: 'everyone' }));
    expect(await code(saveCalendarEntry(manager, { ...entry({ title: 'Audit' }), id }))).toBe(
      'FORBIDDEN',
    );
    expect(await code(saveCalendarEntry(alex, { ...entry({ title: 'Audit' }), id }))).toBe(
      'FORBIDDEN',
    );
    await saveCalendarEntry(manager, {
      ...entry({ title: 'Audit visit', audience: 'everyone' }),
      id,
    });
    expect(await titles(alex)).toContain('Audit visit');
    await deleteCalendarEntry(manager, id);
    expect(await titles(owner)).not.toContain('Audit visit');
  });

  it('lets someone remove their own shared date after losing the right to share it', async () => {
    const { id } = await saveCalendarEntry(
      manager,
      entry({ title: 'Old notice', audience: 'everyone' }),
    );
    await adminDb().execute(sql`
      delete from role_permissions
      where role_id = ${roleIds.manager} and permission = 'calendar.manage'`);
    try {
      const reduced = await contextFor(manager.userId, alphaTenant);
      const again = { ...entry({ title: 'Old notice', audience: 'everyone' }), id };
      expect(await code(saveCalendarEntry(reduced, again))).toBe('FORBIDDEN');
      expect(await code(deleteCalendarEntry(reduced, id))).toBe('OK');
    } finally {
      await adminDb().execute(sql`
        insert into role_permissions (tenant_id, role_id, permission)
        values (${alphaTenant}, ${roleIds.manager}, 'calendar.manage')`);
    }
  });

  it('shares only with people and roles of the same business', async () => {
    const outside = entry({ audience: 'people', userIds: [betaOwner.userId] });
    expect(await code(saveCalendarEntry(alex, outside))).toBe('VALIDATION');
    expect(
      await pgCode(
        withRls(alex, (tx) =>
          tx.insert(calendarEntries).values({
            tenantId: alphaTenant,
            ownerUserId: alex.userId,
            title: 'Outside',
            startsOn: '2031-05-10',
            endsOn: '2031-05-10',
            audience: 'people',
            audienceUserIds: [betaOwner.userId],
          }),
        ),
      ),
    ).toBe('23503');
    const options = await listShareOptions(alex);
    expect(options.people.map((person) => person.name)).toEqual(
      expect.arrayContaining(['Blair Bond', 'Morgan Lead']),
    );
    expect(options.people.map((person) => person.id)).not.toContain(betaOwner.userId);
    expect(options.roles).toEqual([]);
  });

  it('refuses everything once the role loses the calendar', async () => {
    await adminDb().execute(sql`
      delete from role_permissions
      where role_id = ${roleIds.member} and permission in ('calendar.view', 'calendar.create')`);
    try {
      const without = await contextFor(blair.userId, alphaTenant);
      expect(await code(loadCalendar(without, FROM, TO))).toBe('FORBIDDEN');
      expect(await code(saveCalendarEntry(without, entry()))).toBe('FORBIDDEN');
      expect(await withRls(without, (tx) => tx.select().from(calendarEntries))).toEqual([]);
      expect(await listTodayOnCalendar(without, '2031-05-10')).toEqual([]);
    } finally {
      await adminDb().execute(sql`
        insert into role_permissions (tenant_id, role_id, permission) values
          (${alphaTenant}, ${roleIds.member}, 'calendar.view'),
          (${alphaTenant}, ${roleIds.member}, 'calendar.create')`);
    }
  });

  it('is empty in the database when the business’s calendar is switched off', async () => {
    const set = (features: string[]) =>
      adminDb().execute(sql`
        update tenants set features = ${sql.param(`{${features.join(',')}}`)}::text[]
        where id = ${alphaTenant}`);
    await set(FEATURE_KEYS.filter((key) => key !== 'calendar'));
    try {
      expect(await withRls(owner, (tx) => tx.select().from(calendarEntries))).toEqual([]);
      expect(await code(loadCalendar(await contextFor(owner.userId, alphaTenant), FROM, TO))).toBe(
        'FORBIDDEN',
      );
    } finally {
      await set([...FEATURE_KEYS]);
    }
  });
});

describe('dates from other areas', () => {
  const staff = (first: string, last: string, born: string | null, status = 'active') =>
    adminDb().execute(sql`
      insert into employees (tenant_id, first_name, last_name, email, date_of_birth, status, ended_on)
      values (${alphaTenant}, ${first}, ${last}, ${mail(first.toLowerCase())}, ${born}, ${status}::employee_status,
              ${status === 'ended' ? '2026-01-31' : null})`);

  it('shows staff birthdays by day and month, to those allowed to see them', async () => {
    await staff('Casey', 'Current', '1988-05-14');
    await staff('Lee', 'Left', '1990-05-15', 'ended');
    expect(await titles(manager)).toContain('Casey Current’s birthday');
    expect(await titles(manager)).not.toContain('Lee Left’s birthday');
    expect(await titles(alex)).not.toContain('Casey Current’s birthday');

    const raw = (ctx: TenantContext) =>
      withRls(ctx, (tx) => tx.execute(sql`select * from app.staff_birthdays()`));
    expect(await raw(alex)).toEqual([]);
    expect(await raw(betaOwner)).toEqual([]);
    // No year anywhere, so no age either.
    expect(JSON.stringify(await raw(manager))).not.toContain('1988');
  });

  it('shows approved leave to the person and to whoever manages it, never to colleagues', async () => {
    await adminDb().execute(sql`
      insert into leave_requests
        (tenant_id, user_id, leave_type_id, starts_on, ends_on, days, status, note)
      select ${alphaTenant}, ${alex.userId}, id, '2031-05-20', '2031-05-22', 3, 'approved', 'Surgery'
      from leave_types where tenant_id = ${alphaTenant} and name = 'Annual leave'`);
    expect(await titles(alex)).toContain('Annual leave');
    const seen = await loadCalendar(manager, FROM, TO);
    expect(seen.items.map((item) => item.title)).toContain('Alex Ames, Annual leave');
    expect(JSON.stringify(seen)).not.toContain('Surgery');
    expect((await titles(blair)).join()).not.toContain('Annual leave');
  });

  it('shows a person their own published shifts and nobody’s drafts', async () => {
    await adminDb().execute(sql`
      insert into rosters (tenant_id, starts_on, ends_on, status)
      values (${alphaTenant}, '2031-05-05', '2031-05-11', 'published')`);
    await adminDb().execute(sql`
      insert into roster_shifts (tenant_id, roster_id, user_id, starts_at, ends_at, published_at)
      select ${alphaTenant}, r.id, u.id::uuid, '2031-05-06T00:00:00Z', '2031-05-06T06:00:00Z', u.published::timestamptz
      from rosters r, (values (${alex.userId}, now()::text), (${blair.userId}, null)) as u(id, published)
      where r.tenant_id = ${alphaTenant}`);
    expect(await titles(alex)).toContain('Shift');
    expect(await titles(blair)).not.toContain('Shift');
    expect(await titles(manager)).not.toContain('Shift');
  });
});

describe('time and repeats', () => {
  it('keeps the same clock time either side of daylight saving', async () => {
    await adminDb().execute(
      sql`update tenants set timezone = 'Australia/Sydney' where id = ${alphaTenant}`,
    );
    const sydney = await contextFor(alex.userId, alphaTenant);
    await saveCalendarEntry(
      sydney,
      entry({
        title: 'Weekly catch-up',
        allDay: false,
        startTime: '09:00',
        endTime: '09:30',
        startsOn: '2031-03-24',
        endsOn: '2031-03-24',
        repeats: 'weekly',
        repeatsUntil: '2031-04-14',
      }),
    );
    const found = (await loadCalendar(sydney, '2031-03-01', '2031-04-30')).items.filter(
      (item) => item.title === 'Weekly catch-up',
    );
    expect(found.map((item) => [item.startsOn, item.time?.start])).toEqual([
      ['2031-03-24', '09:00'],
      ['2031-03-31', '09:00'],
      ['2031-04-07', '09:00'],
      ['2031-04-14', '09:00'],
    ]);
  });

  it('puts the dates someone can see in their calendar feed, and today’s on My Day', async () => {
    const today = zonedToday('Australia/Sydney');
    const at = { startsOn: today, endsOn: today };
    await saveCalendarEntry(owner, entry({ ...at, title: 'Open day', audience: 'everyone' }));
    await saveCalendarEntry(owner, entry({ ...at, title: 'Owner secret' }));
    const reader = await contextFor(blair.userId, alphaTenant);
    const { url } = await createCalendarFeed(reader);
    const feed = await calendarFeedFor(/calendar\/([^/]+)\.ics$/.exec(url)![1]!);
    if (feed.kind !== 'ok') throw new Error('no feed');
    expect(feed.body).toContain('SUMMARY:Open day');
    expect(feed.body).not.toContain('Owner secret');
    expect((await listTodayOnCalendar(reader, today)).map((item) => item.title)).toEqual([
      'Open day',
    ]);
  });
});

describe('reminders (ADR-150)', () => {
  const minutes = (n: number) =>
    instantToZoned(alex.tenant.timezone, new Date(Date.now() + n * 60_000));
  // A past reminder is refused, so this saves a note and turns it into one that was added long ago.
  const remind = async (title: string, change: object = {}, ctx = alex, kind = 'reminder') => {
    const at = minutes(-5);
    const { id } = await saveCalendarEntry(
      ctx,
      entry({
        title,
        kind: 'note',
        startsOn: at.date,
        endsOn: at.date,
        startTime: at.time,
        ...change,
      }),
    );
    // As if it had been added before it was due.
    await adminDb().execute(
      sql`update calendar_entries set kind = ${kind}, created_at = now() - interval '400 days' where id = ${id}`,
    );
    return id;
  };
  const sweep = () => adminDb().execute(sql`select app.calendar_reminder_sweep()`);
  const reminded = async (title: string) =>
    (
      (await adminDb().execute(sql`
        select user_id from notifications
        where type = 'calendar_reminder' and title = ${`Reminder: ${title}`}`)) as unknown as {
        user_id: string;
      }[]
    ).map((row) => row.user_id);

  it('tells only the owner of a private one, and only once', async () => {
    await remind('Ring the bank');
    await sweep();
    await sweep();
    expect(await reminded('Ring the bank')).toEqual([alex.userId]);
  });

  it('tells the people, role or business it is shared with, and nobody else', async () => {
    await remind('Shared call', { audience: 'people', userIds: [blair.userId] });
    await remind('Managers only', { audience: 'roles', roleIds: [roleIds.manager] }, owner);
    await remind('Fire drill', { audience: 'everyone' }, owner);
    await sweep();
    expect((await reminded('Shared call')).sort()).toEqual([alex.userId, blair.userId].sort());
    expect((await reminded('Managers only')).sort()).toEqual([owner.userId, manager.userId].sort());
    expect((await reminded('Fire drill')).sort()).toEqual([...alphaUsers].sort());
  });

  it('follows repeats', async () => {
    const at = minutes(-5).date;
    const on = (startsOn: string, repeats: string, repeatsUntil = '') => ({
      startsOn,
      endsOn: startsOn,
      repeats,
      repeatsUntil,
    });
    await remind('Weekly due', on(addDaysToDate(at, -21), 'weekly'));
    await remind('Fortnight off', on(addDaysToDate(at, -21), 'fortnightly'));
    await remind('Stopped', on(addDaysToDate(at, -21), 'weekly', addDaysToDate(at, -1)));
    await sweep();
    expect(await reminded('Weekly due')).toEqual([alex.userId]);
    expect(await reminded('Fortnight off')).toEqual([]);
    expect(await reminded('Stopped')).toEqual([]);
  });

  it('stays quiet when it is not due, too late, removed, or not a reminder', async () => {
    const soon = minutes(10);
    const late = minutes(-90);
    await remind('Not yet', { startsOn: soon.date, startTime: soon.time });
    await remind('Too late', { startsOn: late.date, startTime: late.time });
    await remind('Only a note', {}, alex, 'note');
    await deleteCalendarEntry(alex, await remind('Removed'));
    await adminDb().execute(sql`
      update calendar_entries set created_at = now()
      where id = ${await remind('Added late')}`);
    await sweep();
    for (const title of ['Not yet', 'Too late', 'Only a note', 'Removed', 'Added late']) {
      expect(await reminded(title), title).toEqual([]);
    }
  });

  it('refuses one whose time has passed, unless it comes round again', async () => {
    const at = minutes(-5);
    const past = { kind: 'reminder', startsOn: at.date, startTime: at.time };
    expect(await code(saveCalendarEntry(alex, entry(past)))).toBe('VALIDATION');
    expect(await code(saveCalendarEntry(alex, entry({ ...past, repeats: 'weekly' })))).toBe('OK');
    const { id } = await saveCalendarEntry(
      alex,
      entry({ title: 'Later', kind: 'reminder', startsOn: '2031-05-10' }),
    );
    expect(await code(saveCalendarEntry(alex, entry({ ...past, id })))).toBe('VALIDATION');
  });

  it('stays quiet while the calendar is switched off, and people cannot run it', async () => {
    await remind('Switched off');
    const set = (on: boolean) =>
      adminDb().execute(
        on
          ? sql`update tenants set features = array_append(features, 'calendar') where id = ${alphaTenant}`
          : sql`update tenants set features = array_remove(features, 'calendar') where id = ${alphaTenant}`,
      );
    await set(false);
    await sweep();
    await set(true);
    expect(await reminded('Switched off')).toEqual([]);
    expect(
      await pgCode(withRls(alex, (tx) => tx.execute(sql`select app.calendar_reminder_sweep()`))),
    ).toBe('42501');
  });
});
