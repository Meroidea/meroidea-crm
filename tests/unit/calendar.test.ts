import { describe, expect, it } from 'vitest';

import { buildCalendar } from '@/modules/calendar/ical';
import { timeOnDay } from '@/modules/calendar/components/calendar-item';
import { addMonthsToDate, birthdaysBetween, occurrencesBetween } from '@/modules/calendar/repeat';
import { calendarEntrySchema, calendarParamsSchema } from '@/modules/calendar/schemas';

const starts = (
  entry: Partial<Parameters<typeof occurrencesBetween>[0]> & { startsOn: string },
  from: string,
  to: string,
) =>
  occurrencesBetween(
    { endsOn: entry.startsOn, repeats: 'none', repeatsUntil: null, ...entry },
    from,
    to,
  ).map((day) => day.startsOn);

describe('repeating dates', () => {
  it('shows a single date only where it touches the days asked for', () => {
    expect(starts({ startsOn: '2030-05-10' }, '2030-05-01', '2030-05-31')).toEqual(['2030-05-10']);
    expect(starts({ startsOn: '2030-05-10' }, '2030-05-11', '2030-05-31')).toEqual([]);
    expect(
      starts({ startsOn: '2030-04-28', endsOn: '2030-05-02' }, '2030-05-01', '2030-05-31'),
    ).toEqual(['2030-04-28']);
  });

  it('counts weeks from the first one, however long ago', () => {
    expect(
      starts({ startsOn: '2026-01-05', repeats: 'weekly' }, '2030-05-01', '2030-05-31'),
    ).toEqual(['2030-05-06', '2030-05-13', '2030-05-20', '2030-05-27']);
    expect(
      starts({ startsOn: '2030-04-29', repeats: 'fortnightly' }, '2030-05-01', '2030-05-31'),
    ).toEqual(['2030-05-13', '2030-05-27']);
  });

  it('never shows a repeat before it starts or after it stops', () => {
    const entry = {
      startsOn: '2030-05-08',
      repeats: 'weekly' as const,
      repeatsUntil: '2030-05-22',
    };
    expect(starts(entry, '2030-04-01', '2030-06-30')).toEqual([
      '2030-05-08',
      '2030-05-15',
      '2030-05-22',
    ]);
  });

  it('uses the last day of a shorter month, then goes back to the 31st', () => {
    expect(
      starts({ startsOn: '2030-01-31', repeats: 'monthly' }, '2030-02-01', '2030-04-30'),
    ).toEqual(['2030-02-28', '2030-03-31', '2030-04-30']);
    expect(addMonthsToDate('2030-12-31', 2)).toBe('2031-02-28');
    expect(addMonthsToDate('2030-01-01', -1)).toBe('2029-12-01');
  });

  it('keeps a yearly date on its day, and 29 February on the 28th in other years', () => {
    expect(
      starts({ startsOn: '2028-02-29', repeats: 'yearly' }, '2029-01-01', '2032-12-31'),
    ).toEqual(['2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });

  it('includes a repeat still running when the days begin', () => {
    expect(
      occurrencesBetween(
        { startsOn: '2030-01-30', endsOn: '2030-02-02', repeats: 'monthly', repeatsUntil: null },
        '2030-05-01',
        '2030-05-10',
      ),
    ).toEqual([{ startsOn: '2030-04-30', endsOn: '2030-05-03' }]);
  });

  it('agrees with walking every repeat one by one', () => {
    for (const repeats of ['weekly', 'fortnightly', 'monthly', 'yearly'] as const) {
      for (const span of [0, 3, 6]) {
        const endsOn = new Date(Date.UTC(2027, 7, 31 + span)).toISOString().slice(0, 10);
        const entry = { startsOn: '2027-08-31', endsOn, repeats, repeatsUntil: null };
        const all = occurrencesBetween(entry, '2027-08-31', '2031-12-31');
        for (let month = 0; month < 48; month += 1) {
          const from = addMonthsToDate('2027-08-01', month);
          const to = addMonthsToDate('2027-08-28', month);
          expect(occurrencesBetween(entry, from, to)).toEqual(
            all.filter((day) => day.startsOn <= to && day.endsOn >= from),
          );
        }
      }
    }
  });
});

describe('birthdays', () => {
  it('fall once a year, across a new year, and on 28 February when there is no 29th', () => {
    expect(birthdaysBetween(1, 3, '2030-12-30', '2031-02-02')).toEqual(['2031-01-03']);
    expect(birthdaysBetween(2, 29, '2030-02-01', '2030-02-28')).toEqual(['2030-02-28']);
    expect(birthdaysBetween(2, 29, '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
  });
});

describe('the form', () => {
  const base = {
    title: 'Stocktake',
    kind: 'event',
    allDay: true,
    startsOn: '2030-05-10',
    endsOn: '2030-05-10',
    startTime: '',
    endTime: '',
    repeats: 'none',
    repeatsUntil: '',
    location: '',
    note: '',
    audience: 'me',
    userIds: [],
    roleIds: [],
  };
  const fails = (change: object) => {
    const result = calendarEntrySchema.safeParse({ ...base, ...change });
    return result.success ? [] : result.error.issues.map((issue) => issue.path[0]);
  };

  it('accepts a plain date and its own output', () => {
    const parsed = calendarEntrySchema.parse(base);
    expect(calendarEntrySchema.parse(parsed)).toEqual(parsed);
  });

  it('refuses dates and times that make no sense', () => {
    expect(fails({ startsOn: '2030-02-30' })).toContain('startsOn');
    expect(fails({ endsOn: '2030-05-09' })).toContain('endsOn');
    expect(fails({ allDay: false })).toEqual(['startTime', 'endTime']);
    expect(fails({ allDay: false, startTime: '10:00', endTime: '09:00' })).toEqual(['endTime']);
    expect(
      fails({ allDay: false, startTime: '22:00', endTime: '01:00', endsOn: '2030-05-11' }),
    ).toEqual([]);
    expect(fails({ repeats: 'weekly', endsOn: '2030-05-17' })).toEqual(['repeats']);
    expect(fails({ repeats: 'weekly', repeatsUntil: '2030-05-01' })).toEqual(['repeatsUntil']);
  });

  it('gives a reminder or a note one day and at most one time', () => {
    for (const kind of ['reminder', 'note']) {
      const timed = calendarEntrySchema.parse({
        ...base,
        kind,
        startTime: '14:30',
        // Left over from choosing something else first.
        endsOn: '2030-05-12',
        endTime: '09:00',
        location: 'Hall',
      });
      expect(timed).toMatchObject({
        allDay: false,
        endsOn: '2030-05-10',
        startTime: '14:30',
        endTime: '14:30',
        location: null,
      });
      expect(calendarEntrySchema.parse(timed)).toEqual(timed);
      expect(calendarEntrySchema.parse({ ...base, kind, allDay: false })).toMatchObject({
        allDay: true,
        startTime: null,
        endTime: null,
      });
    }
  });

  it('needs someone to share with', () => {
    expect(fails({ audience: 'people' })).toEqual(['userIds']);
    expect(fails({ audience: 'roles' })).toEqual(['roleIds']);
  });

  it('ignores a month or day in the address that is not one', () => {
    expect(calendarParamsSchema.parse({ month: '2030-13', day: '2030-02-31', view: 'x' })).toEqual(
      {},
    );
  });
});

describe('showing and exporting a longer date', () => {
  it('says when it starts, runs on and ends', () => {
    const item = {
      key: 'a',
      group: 'event' as const,
      title: 'Fair',
      startsOn: '2030-05-10',
      endsOn: '2030-05-12',
      time: { start: '09:00', end: '12:30' },
    };
    expect(['2030-05-10', '2030-05-11', '2030-05-12'].map((day) => timeOnDay(item, day))).toEqual([
      'From 9:00 am',
      'All day',
      'Until 12:30 pm',
    ]);
  });

  it('shows and exports one time for a reminder', () => {
    const day = '2030-05-10';
    const item = { key: 'a', title: 'Call', startsOn: day, endsOn: day };
    const time = { start: '14:30', end: '14:30' };
    expect(timeOnDay({ ...item, group: 'reminder', time }, day)).toBe('2:30 pm');
    const at = new Date('2030-05-10T04:30:00Z');
    const body = buildCalendar({
      name: 'Test',
      events: [{ uid: 'a', kind: 'timed', start: at, end: at, summary: 'Call' }],
    });
    expect(body).toContain('DTSTART:20300510T043000Z');
    expect(body).not.toContain('DTEND');
  });

  it('ends an all-day event the day after its last day, as calendar apps expect', () => {
    const body = buildCalendar({
      name: 'Test',
      events: [
        {
          uid: 'a',
          kind: 'all_day',
          date: '2030-05-30',
          endDate: '2030-05-31',
          summary: 'Fair',
          location: 'Hall, level 2',
        },
      ],
    });
    expect(body).toContain('DTSTART;VALUE=DATE:20300530\r\nDTEND;VALUE=DATE:20300601');
    expect(body).toContain('LOCATION:Hall\\, level 2');
  });
});
