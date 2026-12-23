import { describe, expect, it } from 'vitest';

import { buildWorkPeriods } from '@/modules/hiring/work-periods';
import { profileParamsSchema } from '@/modules/hiring/staff-schemas';
import { NOTIFICATION_EMAIL } from '@/modules/notifications/service';
import { noticeToneFor } from '@/modules/notifications/tone';
import { staffDocumentState } from '@/modules/staff-files/catalog';
import { saveAvailabilitySchema, saveStaffDocumentSchema } from '@/modules/staff-files/schemas';

const id = '7f1f6b0e-6c43-4b0e-9d57-0d5f0a3c2b11';
const base = {
  documentType: 'visa',
  expiresOn: '2026-06-30' as string | null,
  checkedAt: new Date() as Date | null,
  supersededAt: null as Date | null,
};

describe('where a staff document stands', () => {
  it('warns from 60 days out, counts the last day as valid, then says expired', () => {
    expect(staffDocumentState(base, '2026-04-30')).toEqual({ kind: 'ok' });
    expect(staffDocumentState(base, '2026-05-01')).toEqual({ kind: 'soon', days: 60 });
    expect(staffDocumentState(base, '2026-06-30')).toEqual({ kind: 'soon', days: 0 });
    expect(staffDocumentState(base, '2026-07-01')).toEqual({ kind: 'expired', days: 1 });
  });

  it('puts being replaced and being unchecked before the date', () => {
    expect(staffDocumentState({ ...base, checkedAt: null }, '2027-01-01').kind).toBe('to_check');
    expect(staffDocumentState({ ...base, supersededAt: new Date() }, '2027-01-01').kind).toBe(
      'replaced',
    );
  });

  it('points out a missing date only where one is expected', () => {
    expect(staffDocumentState({ ...base, expiresOn: null }, '2026-01-01').kind).toBe('no_expiry');
    expect(
      staffDocumentState({ ...base, documentType: 'resume', expiresOn: null }, '2026-01-01').kind,
    ).toBe('ok');
  });
});

describe('what may be saved', () => {
  const input = { employeeId: id, documentType: 'visa', file: null };
  const problems = (value: object) =>
    saveStaffDocumentSchema.safeParse({ ...input, ...value }).error?.issues.map((i) => i.path[0]);

  it('refuses dates out of order and a certificate without a name', () => {
    expect(problems({})).toBeUndefined();
    expect(problems({ issuedOn: '2026-02-01', expiresOn: '2026-01-01' })).toEqual(['expiresOn']);
    expect(problems({ documentType: 'certificate' })).toEqual(['title']);
    expect(problems({ documentType: 'certificate', title: 'Forklift' })).toBeUndefined();
    expect(problems({ documentType: 'made_up' })).toEqual(['documentType']);
  });

  it('needs both times for a day with hours', () => {
    const day = (value: object) =>
      saveAvailabilitySchema.safeParse({
        employeeId: id,
        days: [{ weekday: 1, kind: 'between', from: '09:00', to: '17:00', ...value }],
      }).success;
    expect(day({})).toBe(true);
    // Past midnight is fine; a day that starts and ends at once is not.
    expect(day({ from: '18:00', to: '02:00' })).toBe(true);
    expect(day({ to: '09:00' })).toBe(false);
    expect(day({ to: null })).toBe(false);
  });
});

it('opens the documents section for links made when contracts had their own', () => {
  expect(profileParamsSchema.parse({ section: 'contract' }).section).toBe('documents');
  expect(profileParamsSchema.parse({ section: 'nope' }).section).toBeUndefined();
  expect(profileParamsSchema.parse({})).toEqual({});
});

it('has an email and the right card for every staff document notice', () => {
  for (const type of ['staff_document', 'my_document']) {
    expect(NOTIFICATION_EMAIL[`${type}_expiring`]).toBeTruthy();
    expect(NOTIFICATION_EMAIL[`${type}_expired`]).toBeTruthy();
    expect(noticeToneFor(`${type}_expiring`)).toBe('warning');
    expect(noticeToneFor(`${type}_expired`)).toBe('error');
  }
  expect(NOTIFICATION_EMAIL.staff_document_uploaded).toBeTruthy();
});

describe('timesheet periods', () => {
  const entry = (date: string, status: 'pending' | 'approved' | 'rejected', running = false) => ({
    date,
    minutes: running ? 0 : 480,
    status,
    running,
  });
  const run = (input: Partial<Parameters<typeof buildWorkPeriods>[0]>) =>
    buildWorkPeriods({
      rosters: [{ id: 'r1', startsOn: '2026-03-02', endsOn: '2026-03-08' }],
      entries: [],
      shifts: [],
      payslips: [],
      today: '2026-03-20',
      ...input,
    });

  it('adds up a roster period and never counts rejected time', () => {
    const [period] = run({
      entries: [
        entry('2026-03-02', 'approved'),
        entry('2026-03-03', 'pending'),
        entry('2026-03-04', 'rejected'),
      ],
      shifts: [{ date: '2026-03-02', minutes: 450 }],
    });
    expect(period).toMatchObject({
      rosteredMinutes: 450,
      workedMinutes: 960,
      approvedMinutes: 480,
      waiting: 1,
      status: 'waiting',
    });
  });

  it('shows pay only once its payslip exists, and paid once released', () => {
    const entries = [entry('2026-03-02', 'approved')];
    expect(run({ entries })[0]).toMatchObject({ gross: null, status: 'approved' });
    expect(
      run({ entries, payslips: [{ rosterId: 'r1', gross: '240.00', status: 'released' }] })[0],
    ).toMatchObject({ gross: '240.00', status: 'paid' });
  });

  it('keeps time worked outside a roster, without counting any day twice', () => {
    const periods = run({
      // The roster covers Wednesday to Friday of a week that was also worked on Monday and Sunday.
      rosters: [{ id: 'r1', startsOn: '2026-03-04', endsOn: '2026-03-06' }],
      entries: ['2026-03-02', '2026-03-04', '2026-03-08'].map((day) => entry(day, 'approved')),
    });
    expect(periods.map(({ from, to }) => [from, to])).toEqual([
      ['2026-03-07', '2026-03-08'],
      ['2026-03-04', '2026-03-06'],
      ['2026-03-02', '2026-03-03'],
    ]);
    expect(periods.reduce((sum, period) => sum + period.workedMinutes, 0)).toBe(480 * 3);
  });

  it('says someone is clocked in, and leaves out periods with nothing in them', () => {
    expect(run({ entries: [entry('2026-03-02', 'pending', true)] })[0]?.status).toBe('running');
    expect(run({})).toEqual([]);
  });
});
