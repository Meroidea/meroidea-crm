import { describe, expect, it } from 'vitest';

import { awardInterpreter, type AwardPayInput, type AwardShift } from '@/modules/awards';
import { buildRateSchedule, type AwardEmployment } from '@/modules/hiring/award-rates';
import { awardPayFor } from '@/modules/roster/insights';

// The Commission's rows for rates operative from 1 July 2026.
import rows from '../fixtures/fwc-award-rows-more.json';

type Sample = Exclude<keyof typeof rows, 'hospitalityAllowances'>;
const AWARD: Record<Sample, string> = {
  retailLevel1: 'MA000004',
  fastFoodLevel1: 'MA000003',
  fastFoodLevel2: 'MA000003',
  hospitalityLevel2: 'MA000009',
  clerksLevel1: 'MA000002',
  clerks18: 'MA000002',
};
const scheduleFor = (sample: Sample, employment: AwardEmployment) =>
  buildRateSchedule({
    awardCode: AWARD[sample],
    classificationRef: 'x',
    employment,
    payRate: rows[sample].payRate,
    penalties: rows[sample].penalties,
    allowances: sample === 'hospitalityLevel2' ? rows.hospitalityAllowances : [],
    today: '2026-10-13',
  });

let next = 0;
const shift = (date: string, startTime: string, endTime: string, unpaid = 0): AwardShift => ({
  id: `s${(next += 1)}`,
  date,
  startTime,
  endTime,
  unpaidBreakMinutes: unpaid,
});
const payFor = (
  sample: Sample,
  employment: AwardEmployment,
  shifts: AwardShift[],
  options: Partial<AwardPayInput> = {},
) => {
  const interpreter = awardInterpreter(AWARD[sample]);
  if (!interpreter) throw new Error('no rules for this award');
  return interpreter.pay({
    employment,
    schedule: scheduleFor(sample, employment),
    agreedHourly: null,
    shifts,
    publicHolidays: new Set(),
    weeks: 1,
    under18: false,
    ...options,
  });
};
const summary = (result: ReturnType<typeof payFor>) =>
  result.lines.map((line) => [line.label, line.minutes, line.rate]);
const week = (from: string, to: string, unpaid = 0) =>
  ['12', '13', '14', '15', '16'].map((day) => shift(`2026-10-${day}`, from, to, unpaid));

// October 2026: the 12th is a Monday, the 17th a Saturday.
describe('General Retail Industry Award (MA000004)', () => {
  it('pays the higher rate from 6 pm on a weekday (cl 22.1)', () => {
    const result = payFor('retailLevel1', 'part_time', [shift('2026-10-14', '15:00', '20:00')]);
    expect(summary(result)).toEqual([
      ['Ordinary hours', 180, '27.81'],
      ['After 6 pm, Monday to Friday', 120, '34.76'],
    ]);
  });

  it('pays overtime outside the span of hours, unless the shop trades late (cl 15.1, 15.2)', () => {
    const saturday = [shift('2026-10-17', '15:00', '20:00')];
    const early = payFor('retailLevel1', 'casual', saturday);
    expect(summary(early)).toEqual([
      ['Saturday', 180, '41.72'],
      // No casual overtime row is published: 175% of the minimum rate (cl 21.2(c) Table 11).
      ['Overtime, Monday to Saturday, first 3 hours', 120, '48.67'],
    ]);
    expect(early.warnings.map((warning) => warning.clause)).toContain('15.2(c)');

    const late = payFor('retailLevel1', 'casual', saturday, { tradesLate: true });
    expect(summary(late)).toEqual([['Saturday', 300, '41.72']]);
    expect(late.warnings).toEqual([]);
  });

  it('allows 11 ordinary hours on one day a week and 9 on the others (cl 15.4, 15.5)', () => {
    const result = payFor('retailLevel1', 'full_time', [
      shift('2026-10-12', '07:00', '18:00', 60),
      shift('2026-10-13', '07:00', '18:00', 0),
    ]);
    // Monday's 10 hours: 9 ordinary and 1 of overtime. Tuesday's 11 are the week's long day.
    expect(summary(result)).toEqual([
      ['Ordinary hours', 540, '27.81'],
      ['Overtime, Monday to Saturday, first 3 hours', 60, '41.72'],
      ['Ordinary hours', 660, '27.81'],
    ]);
  });

  it('steps overtime up after 3 hours, and pays public holiday overtime at its own rate', () => {
    const long = payFor('retailLevel1', 'full_time', [
      ...week('08:00', '16:06', 30),
      shift('2026-10-17', '08:00', '12:00'),
    ]);
    expect(summary(long).slice(-2)).toEqual([
      ['Overtime, Monday to Saturday, first 3 hours', 180, '41.72'],
      ['Overtime, Monday to Saturday, after 3 hours', 60, '55.62'],
    ]);
    const holiday = payFor('retailLevel1', 'casual', [shift('2026-10-13', '19:00', '22:00')], {
      publicHolidays: new Set(['2026-10-13']),
    });
    expect(summary(holiday)).toEqual([
      ['Public holiday', 120, '69.53'],
      ['Overtime, public holiday', 60, '76.48'],
    ]);
  });

  it('tops a casual up to 3 hours for the day, not for each part of it (cl 11.2)', () => {
    const short = payFor('retailLevel1', 'casual', [shift('2026-10-14', '10:00', '12:00')]);
    expect(summary(short)).toEqual([
      ['Ordinary hours', 120, '34.76'],
      ['Casual minimum of 3h', 60, '34.76'],
    ]);
    const parts = payFor('retailLevel1', 'casual', [
      shift('2026-10-14', '10:00', '12:00'),
      shift('2026-10-14', '14:00', '15:00'),
    ]);
    expect(parts.lines.some((line) => line.kind === 'minimumPayment')).toBe(false);
  });

  it('points out fewer than 12 hours off, for a casual too (cl 16.6)', () => {
    const result = payFor('retailLevel1', 'casual', [
      shift('2026-10-14', '16:00', '21:00'),
      shift('2026-10-15', '08:00', '12:00'),
    ]);
    expect(result.warnings.map((warning) => warning.clause)).toContain('16.6');
  });
});

describe('Fast Food Industry Award (MA000003)', () => {
  it('pays late hours on a weekday at 110% and 115% (cl 21)', () => {
    const result = payFor('fastFoodLevel2', 'full_time', [shift('2026-10-14', '20:00', '01:00')]);
    expect(result.lines.map((line) => [line.label, line.minutes])).toEqual([
      ['Ordinary hours', 120],
      ['10 pm to midnight, Monday to Friday', 120],
      ['Midnight to 6 am, Monday to Friday', 60],
    ]);
    const [ordinary, evening, night] = result.lines.map((line) => Number(line.rate));
    expect(evening).toBeCloseTo((ordinary ?? 0) * 1.1, 1);
    expect(night).toBeCloseTo((ordinary ?? 0) * 1.15, 1);
  });

  it('pays Level 1 its own Sunday rate, and the other levels theirs (cl 21)', () => {
    const sunday = (sample: Sample) => {
      const [line] = payFor(sample, 'casual', [shift('2026-10-18', '10:00', '14:00')]).lines;
      return Number(line?.rate) / Number(scheduleFor(sample, 'casual').baseHourly);
    };
    expect(sunday('fastFoodLevel1')).toBeCloseTo(1.5, 2);
    expect(sunday('fastFoodLevel2')).toBeCloseTo(1.75, 2);
  });

  it('pays overtime past the rostered hours, for full-timers as well (cl 20.2, 20.3)', () => {
    const shifts = [shift('2026-10-14', '09:00', '15:00')];
    const roster = { rosteredMinutesByDate: { '2026-10-14': 300 } };
    for (const employment of ['full_time', 'part_time'] as const) {
      expect(
        payFor('fastFoodLevel2', employment, shifts, roster).lines.map((line) => [
          line.kind,
          line.minutes,
        ]),
      ).toEqual([
        ['ordinary', 300],
        ['overtime', 60],
      ]);
    }
    expect(payFor('fastFoodLevel2', 'casual', shifts, roster).lines).toHaveLength(1);
  });

  it('pays at least 4 hours for a Sunday that is all overtime (cl 20.5)', () => {
    const result = payFor('fastFoodLevel2', 'full_time', [
      ...week('08:00', '16:06', 30),
      shift('2026-10-18', '10:00', '12:00'),
    ]);
    expect(result.lines.slice(-2).map((line) => [line.label, line.minutes])).toEqual([
      ['Overtime, Sunday', 120],
      ['Sunday minimum of 4h', 120],
    ]);
  });
});

describe('Hospitality Industry (General) Award (MA000009)', () => {
  it('adds the late amounts from 7 pm, for each hour or part (cl 29.2)', () => {
    const result = payFor('hospitalityLevel2', 'casual', [
      shift('2026-10-14', '17:00', '00:30', 30),
    ]);
    expect(result.lines.map((line) => [line.label, line.minutes, line.rate, line.cents])).toEqual([
      ['Ordinary hours', 420, '33.85', 23_695],
      ['7 pm to midnight, per hour or part', null, '2.95', 1475],
      ['Midnight to 7 am, per hour or part', null, '4.42', 442],
    ]);
  });

  it('pays weekend overtime at one rate, with no casual loading on it (cl 28.4)', () => {
    const result = payFor('hospitalityLevel2', 'casual', [
      ...week('09:00', '17:06', 30),
      shift('2026-10-17', '10:00', '13:00'),
    ]);
    expect(summary(result).at(-1)).toEqual(['Overtime, weekend', 180, '54.16']);
  });

  it('pays one split shift amount a day, set by the gap (cl 26.14)', () => {
    const split = (secondStart: string) =>
      payFor('hospitalityLevel2', 'full_time', [
        shift('2026-10-14', '09:00', '13:00'),
        shift('2026-10-14', secondStart, '19:00'),
      ])
        .lines.filter((line) => line.kind === 'allowance')
        .map((line) => line.rate);
    expect(split('14:30')).toEqual([]);
    expect(split('15:00')).toEqual(['3.69']);
    expect(split('16:00')).toEqual(['3.69']);
    expect(split('16:30')).toEqual(['5.60']);
  });

  it('asks for a meal break only past 6 hours (cl 16.2, 16.4)', () => {
    const at = (end: string) =>
      payFor('hospitalityLevel2', 'full_time', [shift('2026-10-14', '09:00', end)]).warnings.some(
        (warning) => warning.clause === '16.2',
      );
    expect(at('15:00')).toBe(false);
    expect(at('15:30')).toBe(true);
  });
});

describe('Clerks—Private Sector Award (MA000002)', () => {
  it('ends ordinary hours at 7 pm on a weekday and 12.30 pm on a Saturday (cl 13.3)', () => {
    const evening = payFor('clerksLevel1', 'full_time', [shift('2026-10-14', '17:00', '20:00')]);
    expect(evening.lines.map((line) => [line.kind, line.minutes])).toEqual([
      ['ordinary', 120],
      ['overtime', 60],
    ]);
    const saturday = payFor('clerksLevel1', 'full_time', [shift('2026-10-17', '09:30', '13:30')]);
    expect(saturday.lines.map((line) => [line.kind, line.minutes])).toEqual([
      ['saturday', 180],
      ['overtime', 60],
    ]);
  });

  it('pays Sunday as overtime with a 4-hour minimum (cl 21.4)', () => {
    const result = payFor('clerksLevel1', 'casual', [shift('2026-10-18', '10:00', '11:00')]);
    expect(result.lines.map((line) => [line.label, line.minutes])).toEqual([
      ['Overtime, Sunday', 60],
      ['Sunday minimum of 4h', 180],
    ]);
    const base = Number(rows.clerksLevel1.payRate.calculated_rate);
    expect(Number(result.lines[0]?.rate)).toBeCloseTo(base * 2.25, 1);
  });

  it('pays at least 3 hours for a Saturday after a full week (cl 21.4(b))', () => {
    const saturday = shift('2026-10-17', '08:00', '09:00');
    const full = payFor('clerksLevel1', 'full_time', [...week('09:00', '17:06', 30), saturday]);
    expect(full.lines.at(-1)).toMatchObject({ label: 'Saturday overtime minimum of 3h' });
    const alone = payFor('clerksLevel1', 'full_time', [saturday]);
    expect(alone.lines.some((line) => line.kind === 'minimumPayment')).toBe(false);
  });

  it('works out a junior casual’s overtime from the published casual rates, to the cent', () => {
    const result = payFor('clerks18', 'casual', [shift('2026-10-14', '19:00', '22:00')]);
    const holiday = rows.clerks18.penalties.find(
      (row) => row.rate === 275 && /casual/i.test(row.clause_description),
    );
    const base = Number(holiday?.penalty_calculated_value) / 2.75;
    expect(Number(result.lines[0]?.rate)).toBeCloseTo(base * 1.75, 1);
  });
});

describe('a classification whose rates are not all published', () => {
  it('is left to the hourly rate instead of being paid nothing', () => {
    const schedule = { ...scheduleFor('retailLevel1', 'casual'), groups: [] };
    expect(awardInterpreter('MA000004')?.missingRates(schedule)).toContain('ordinary');
    const award = { code: 'MA000004', employment: 'casual' as const, schedule, under18: false };
    const worked = {
      id: 'x',
      userId: 'a',
      date: '2026-10-14',
      startTime: '10:00',
      endTime: '14:00',
      breakMinutes: 0,
      paidMinutes: 240,
    };
    const rates = { a: { hourly: '34.76', loadings: {}, award } };
    expect(awardPayFor('a', [worked], rates, new Set(), 1, false)).toBeNull();
  });
});
