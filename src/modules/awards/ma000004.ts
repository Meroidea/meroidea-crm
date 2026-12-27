import { HOUR, interpreterFor, type AwardRules } from './engine';

/**
 * General Retail Industry Award 2020 (MA000004), from the Fair Work Commission's consolidated
 * text incorporating all amendments up to and including 1 July 2026.
 */
const rules: AwardRules = {
  code: 'MA000004',
  name: 'General Retail Industry Award 2020',
  textAsAt: '2026-07-01',
  applied: [
    'Saturday, Sunday and public holiday rates, and the higher rate after 6 pm, Monday to Friday.',
    'Overtime over 9 hours a day (11 on one day a week) or 38 hours a week, outside the hours the award treats as ordinary, and for part-timers past their rostered hours.',
    'The casual minimum of 3 hours a day.',
  ],
  notApplied: [
    'Shift work and early-morning baking (cl 23 to 26): everyone is paid as someone who is not a shift worker.',
    'Double pay after fewer than 12 hours off between days (cl 16.6): it is pointed out, not added.',
    'Part-time hours are checked against the roster. Hours rostered beyond the written agreement, without a written change, are overtime too (cl 10.6, 10.8).',
    'The 1.5-hour minimum for school-age staff after school (cl 11.3), and earlier or later hours for newsagencies and video shops (cl 15.2(a), (b)).',
    'First aid, liquor licence, cold work, meal and laundry allowances (cl 19).',
    'Rostered days off, time off instead of overtime (cl 21.3) and leave instead of public holiday pay (cl 22.2).',
  ],
  rates: {
    ordinary: { table: 'ordinary', line: /^ordinary hours$/i },
    evening: { table: 'ordinary', line: /^monday to friday,? after 6\.00 ?pm$/i },
    saturday: { table: 'ordinary', line: /^saturday$/i },
    sunday: { table: 'ordinary', line: /^sunday$/i },
    publicHoliday: { table: 'ordinary', line: /^public holiday$/i },
    // cl 21.2(c) Table 11, column 3: the Commission lists no overtime rows for casuals.
    overtimeFirst: {
      table: 'overtime',
      line: /^monday to saturday\s[-–—]\sfirst 3 hours$/i,
      casualPercent: 175,
    },
    overtimeAfter: {
      table: 'overtime',
      line: /^monday to saturday\s[-–—]\safter 3 hours$/i,
      casualPercent: 225,
    },
    overtimeSunday: {
      table: 'overtime',
      line: /^sunday\s[-–—]\sall day$/i,
      casualPercent: 225,
    },
    overtimePublicHoliday: { table: 'overtime', line: /^public holiday$/i, casualPercent: 275 },
  },
  // cl 15.4, 15.5, 21.2(a)
  dailyMax: { permanent: 9 * HOUR, casual: 9 * HOUR },
  longDay: { minutes: 11 * HOUR },
  // cl 15.1 Table 2, and until 11 pm every day under cl 15.2(c).
  span: (weekday, tradesLate) => ({
    from: weekday === 0 ? 9 * HOUR : 7 * HOUR,
    to: tradesLate ? 23 * HOUR : weekday === 0 || weekday === 6 ? 18 * HOUR : 21 * HOUR,
  }),
  lateTradingHint: {
    clause: '15.2(c)',
    message:
      'Time after 9 pm on a weekday or 6 pm at a weekend is paid as overtime. If the shop trades past those times, turn on late trading in the roster rules and ordinary hours run to 11 pm.',
  },
  // cl 10.8
  beyondRoster: ['part_time'],
  overtime: {
    clause: '21.2',
    firstBand: 3 * HOUR,
    weekday: { label: 'Monday to Saturday', first: 'overtimeFirst', after: 'overtimeAfter' },
    saturday: { label: 'Monday to Saturday', first: 'overtimeFirst', after: 'overtimeAfter' },
    sunday: { label: 'Sunday', first: 'overtimeSunday' },
    publicHoliday: { label: 'public holiday', first: 'overtimePublicHoliday' },
  },
  // cl 22.1 Table 12
  windows: [
    {
      from: 18 * HOUR,
      to: 24 * HOUR,
      label: 'After 6 pm, Monday to Friday',
      pays: { rate: 'evening' },
    },
  ],
  clauses: { ordinary: '17', casual: '11.1', penalties: '22.1' },
  casualMinimum: { minutes: 3 * HOUR, clause: '11.2', per: 'day' },
  mealBreak: {
    needed: (minutes) => minutes > 5 * HOUR,
    clause: '16.2',
    consequence: 'Nobody can be required to work more than 5 hours without one (cl 16.5(c)).',
  },
  continuousClause: '15.3',
  dailyMinimum: {
    part_time: {
      minutes: 3 * HOUR,
      clause: '10.9',
      message: 'A part-time employee must be engaged for at least 3 hours in a row on a day.',
    },
  },
  betweenDays: {
    minutes: 12 * HOUR,
    clause: '16.6',
    casuals: true,
    message:
      'There must be 12 hours between finishing one day and starting the next, or 10 if that has been agreed. Without it, every hour is paid at double the minimum rate until the break is taken.',
  },
  weeklyDays: [
    {
      who: ['full_time', 'part_time', 'casual'],
      days: 6,
      clause: '15.7(e)',
      message: 'Nobody may work more than 6 days in a row.',
    },
    {
      who: ['full_time', 'part_time', 'casual'],
      days: 5,
      clause: '15.7(b), (c)',
      message:
        'Ordinary hours fall on at most 5 days a week, or 6 in one week when the other week of the fortnight has no more than 4.',
    },
  ],
};

export const MA000004 = interpreterFor(rules);
