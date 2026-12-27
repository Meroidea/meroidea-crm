import type { AwardRateSchedule } from '@/modules/hiring/award-rates';

import { findRates, HOUR, interpreterFor, type AwardRules } from './engine';

/**
 * Restaurant Industry Award 2020 (MA000119), from the Fair Work Commission's consolidated text
 * incorporating all amendments up to and including 1 July 2026.
 */
const rules: AwardRules = {
  code: 'MA000119',
  name: 'Restaurant Industry Award 2020',
  textAsAt: '2026-07-01',
  applied: [
    'Saturday, Sunday and public holiday rates.',
    'The extra amount for each hour from 10 pm to 6 am, Monday to Friday.',
    'Overtime over 11.5 hours a day (12 for casuals) or 38 hours a week, and for part-timers past their rostered hours.',
    'Split shift allowance, the casual minimum of 2 hours, and the public holiday minimum.',
  ],
  notApplied: [
    'Work on a rostered day off (cl 23.1(d), (e)): rostered days off are not recorded.',
    'The 8-hour break after overtime (cl 23.2) and time off instead of overtime (cl 23.5).',
    'Limits counted over four weeks: days over 10 hours (cl 15.1(c), (d)) and 8 full days off (cl 15.1(f)).',
    'Meal allowances, tool and clothing allowances (cl 21.2, 21.4, 21.5), and the extra pay when a meal break is not given (cl 16.5, 16.6).',
    'Part-day public holidays, substituted holidays and the leave-instead arrangement (cl 24.4(c) to (g), 30.2).',
    'Annualised wage arrangements (cl 20), apprentice conditions (cl 12) and juniors serving liquor (cl 13.5).',
  ],
  rates: {
    ordinary: { table: 'ordinary', line: /^ordinary hours$/i },
    saturday: { table: 'ordinary', line: /^saturday$/i },
    // Level 3 and above have their own Sunday rate for casuals; only one applies to a level.
    sunday: { table: 'ordinary', line: /^sunday(\s[-–—]\s.*)?$/i },
    publicHoliday: { table: 'ordinary', line: /^public holiday$/i },
    overtimeWeekdayFirst: {
      table: 'overtime',
      line: /^monday to friday\s[-–—]\sfirst 2 hours$/i,
    },
    overtimeWeekdayAfter: {
      table: 'overtime',
      line: /^monday to friday\s[-–—]\safter 2 hours$/i,
    },
    overtimeSaturdayFirst: { table: 'overtime', line: /^saturday\s[-–—]\sfirst 2 hours$/i },
    overtimeSaturdayAfter: { table: 'overtime', line: /^saturday\s[-–—]\safter 2 hours$/i },
    overtimeSunday: { table: 'overtime', line: /^sunday\s[-–—]\sall time worked$/i },
  },
  amounts: {
    evening: /^penalty.*10\.00 pm to midnight/i,
    night: /^penalty.*midnight to 6\.00 am/i,
    splitShift: /^split shift allowance/i,
  },
  // cl 15.1(b), 10.13(b)(ii) for permanents; cl 11.2(a), 11.5 for casuals.
  dailyMax: { permanent: 11.5 * HOUR, casual: 12 * HOUR },
  // cl 10.13(b)(iii)
  beyondRoster: ['part_time'],
  overtime: {
    clause: '23.4',
    // cl 23.4 Table 7, with each day standing alone (cl 23.3).
    firstBand: 2 * HOUR,
    weekday: {
      label: 'Monday to Friday',
      first: 'overtimeWeekdayFirst',
      after: 'overtimeWeekdayAfter',
    },
    saturday: {
      label: 'Saturday',
      first: 'overtimeSaturdayFirst',
      after: 'overtimeSaturdayAfter',
    },
    sunday: { label: 'Sunday', first: 'overtimeSunday' },
    // Table 7 has no public holiday row and its note sends public holiday work to clause 24.
  },
  // cl 24.1, 24.2 Table 8
  windows: [
    {
      from: 22 * HOUR,
      to: 24 * HOUR,
      label: '10 pm to midnight, per hour or part',
      pays: { amount: 'evening' },
    },
    {
      from: 0,
      to: 6 * HOUR,
      label: 'Midnight to 6 am, per hour or part',
      pays: { amount: 'night' },
    },
  ],
  clauses: { ordinary: '18', casual: '11.1', penalties: '24.2' },
  casualMinimum: { minutes: 2 * HOUR, clause: '11.3', per: 'shift' },
  holidayMinimum: {
    permanent: { minutes: 4 * HOUR, clause: '24.4(a)' },
    casual: { minutes: 2 * HOUR, clause: '24.4(b)' },
  },
  mealBreak: {
    needed: (minutes) => minutes >= 5 * HOUR,
    clause: '16.2',
    consequence:
      'If it is not given, half the ordinary rate extra is owed from when it was due (cl 16.5, 16.6).',
  },
  split: {
    clause: '21.3(b)',
    label: 'Split shift allowance',
    spread: { minutes: 12 * HOUR, clause: '15.1(g)' },
    // Each separate work period of 2 hours or more earns one.
    amounts: (day) =>
      day.flatMap((period, index) =>
        period.minutes >= 2 * HOUR ? [{ index, amount: 'splitShift' }] : [],
      ),
  },
  dailyMinimum: {
    part_time: {
      minutes: 3 * HOUR,
      clause: '10.7(b)',
      message: 'A part-time employee must not be rostered for fewer than 3 hours in a day.',
    },
    full_time: {
      minutes: 6 * HOUR,
      clause: '15.1(a)',
      message: 'A full-time employee works at least 6 ordinary hours on a day they work.',
    },
  },
  casualDayWarning: {
    clause: '11.2(a)',
    message: 'A casual may be engaged for at most 12 hours a day or shift; the rest is overtime.',
  },
  partTimeDayMax: {
    clause: '10.7(b)',
    message: 'A part-time employee must not be rostered for more than 11.5 hours in a day.',
  },
  under18ShiftMax: { minutes: 10 * HOUR, clause: '13.3' },
  betweenDays: {
    minutes: 10 * HOUR,
    clause: '15.1(e)',
    casuals: false,
    message:
      'There must be at least 10 hours between finishing work one day and starting the next.',
  },
  weeklyDays: [
    {
      who: ['part_time'],
      days: 5,
      clause: '10.7(c)',
      message: 'A part-time employee must have 2 days off each week.',
    },
  ],
};

export const readRates = (schedule: AwardRateSchedule) => findRates(rules, schedule);

export const MA000119 = interpreterFor(rules);
