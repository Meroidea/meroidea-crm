import { HOUR, interpreterFor, type AwardRules } from './engine';

/**
 * Clerks—Private Sector Award 2020 (MA000002), from the Fair Work Commission's consolidated text
 * incorporating all amendments up to and including 1 July 2026.
 */
const rules: AwardRules = {
  code: 'MA000002',
  name: 'Clerks—Private Sector Award 2020',
  textAsAt: '2026-07-01',
  applied: [
    'The Saturday rate until 12.30 pm, and public holiday rates.',
    'Overtime over 10 hours a day or 38 hours a week, before 7 am or after 7 pm, on Saturday afternoon and on Sunday, and for part-timers past their rostered hours.',
    'The casual minimum of 3 hours, and the 4-hour minimum on a Sunday or public holiday.',
  ],
  notApplied: [
    'Shift work (cl 25 to 31): everyone is paid as someone who is not a shift worker.',
    'Ordinary hours moved by up to an hour by agreement (cl 13.4), or set by another award at the workplace (cl 13.5), which includes ordinary hours on a Sunday (cl 24.3).',
    'The half-hour of overtime in a week needed before it is paid (cl 21.3): shorter overtime is paid too.',
    'Part-time hours are checked against the roster. Hours rostered beyond the written agreement, without a written change, are overtime too (cl 10.3, 10.6).',
    'Being called back to work (cl 21.5), and double pay after fewer than 10 hours off following overtime (cl 22).',
    'First aid, laundry, meal and vehicle allowances, double pay for working through a meal break (cl 15.4), and annualised wage arrangements.',
  ],
  rates: {
    ordinary: { table: 'ordinary', line: /^monday to friday$/i },
    saturday: { table: 'ordinary', line: /^saturday$/i },
    sunday: { table: 'ordinary', line: /^sunday$/i },
    publicHoliday: { table: 'ordinary', line: /^public holiday$/i },
    // cl 21.4(a) Table 5, column 3: the Commission lists no overtime rows for casuals.
    overtimeFirst: {
      table: 'overtime',
      line: /^monday to saturday\s[-–—]\sfirst 2 hours$/i,
      casualPercent: 175,
    },
    overtimeAfter: {
      table: 'overtime',
      line: /^monday to saturday\s[-–—]\safter 2 hours$/i,
      casualPercent: 225,
    },
    overtimeSunday: {
      table: 'overtime',
      line: /^sunday\s[-–—]\sall day$/i,
      casualPercent: 225,
    },
    overtimePublicHoliday: { table: 'overtime', line: /^public holiday$/i, casualPercent: 275 },
  },
  // cl 13.7, 21.1(b)
  dailyMax: { permanent: 10 * HOUR, casual: 10 * HOUR },
  // cl 13.3: no ordinary hours on a Sunday for someone who is not a shift worker.
  span: (weekday) =>
    weekday === 0 ? null : { from: 7 * HOUR, to: weekday === 6 ? 12.5 * HOUR : 19 * HOUR },
  // cl 10.6, 21.1(e)
  beyondRoster: ['part_time'],
  overtime: {
    clause: '21.4',
    firstBand: 2 * HOUR,
    weekday: { label: 'Monday to Saturday', first: 'overtimeFirst', after: 'overtimeAfter' },
    saturday: { label: 'Monday to Saturday', first: 'overtimeFirst', after: 'overtimeAfter' },
    sunday: { label: 'Sunday', first: 'overtimeSunday' },
    publicHoliday: { label: 'public holiday', first: 'overtimePublicHoliday' },
  },
  windows: [],
  clauses: { ordinary: '16', casual: '11.1', penalties: '24' },
  casualMinimum: { minutes: 3 * HOUR, clause: '11.4', per: 'shift' },
  holidayMinimum: {
    permanent: { minutes: 4 * HOUR, clause: '24.4(d)' },
    casual: { minutes: 4 * HOUR, clause: '24.4(d)' },
  },
  sundayMinimum: { minutes: 4 * HOUR, clause: '21.4(c)', onlyOvertime: false },
  saturdayAfterFullWeek: { minutes: 3 * HOUR, clause: '21.4(b)', weekMinutes: 38 * HOUR },
  mealBreak: {
    needed: (minutes) => minutes > 5 * HOUR,
    clause: '15.3',
    consequence:
      'Someone who has to work through it is paid double the minimum rate until they get one (cl 15.4).',
  },
  continuousClause: '13.6(a)',
  dailyMinimum: {
    part_time: {
      minutes: 3 * HOUR,
      clause: '10.5',
      message: 'A part-time employee must be rostered for at least 3 hours in a row on any shift.',
    },
  },
  weeklyDays: [],
};

export const MA000002 = interpreterFor(rules);
