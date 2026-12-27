import { HOUR, interpreterFor, type AwardRules } from './engine';

/**
 * Fast Food Industry Award 2020 (MA000003), from the Fair Work Commission's consolidated text
 * incorporating all amendments up to and including 1 July 2026.
 */
const rules: AwardRules = {
  code: 'MA000003',
  name: 'Fast Food Industry Award 2020',
  textAsAt: '2026-07-01',
  applied: [
    'Saturday, Sunday and public holiday rates, and the higher rates from 10 pm to 6 am, Monday to Friday.',
    'Overtime over 11 hours a day or 38 hours a week, and for full-timers and part-timers past their rostered hours.',
    'The casual minimum of 3 hours a day, and the 4-hour minimum for a Sunday worked as overtime.',
  ],
  notApplied: [
    'Overtime for a sixth day in the week (cl 20.2(a)(ii), 20.3(a)(ii)): it is pointed out, not added.',
    'Hours worked before the rostered start or after the rostered finish count as overtime only when the day runs longer than rostered (cl 20.2(b), (c), 20.3(b), (c)).',
    'Part-time hours are checked against the roster. Hours rostered beyond the written agreement, without a written change, are overtime too (cl 10.3, 20.3).',
    'Meal, laundry, cold work and delivery vehicle allowances (cl 17).',
    'Time off instead of overtime (cl 20.7) and other arrangements for public holidays.',
  ],
  rates: {
    ordinary: { table: 'ordinary', line: /^ordinary hours$/i },
    evening: { table: 'ordinary', line: /between 10\.00 ?pm and midnight$/i },
    night: { table: 'ordinary', line: /after midnight and before 6\.00 ?am$/i },
    saturday: { table: 'ordinary', line: /^saturday$/i },
    // Level 1 has a lower Sunday rate; the row for the other levels carries no figure.
    sunday: { table: 'ordinary', line: /^sunday\s[-–—]\slevels?\s.*$/i },
    publicHoliday: { table: 'ordinary', line: /^public holiday$/i },
    overtimeFirst: { table: 'overtime', line: /^monday to saturday\s[-–—]\sfirst 2 hours$/i },
    overtimeAfter: { table: 'overtime', line: /^monday to saturday\s[-–—]\safter 2 hours$/i },
    overtimeSunday: { table: 'overtime', line: /^sunday\s[-–—]\sall hours$/i },
    overtimePublicHoliday: { table: 'overtime', line: /^public holiday\s[-–—]\sall hours$/i },
  },
  // cl 13.5, 20.2(a)(iii), 20.3(a), 20.4(b)
  dailyMax: { permanent: 11 * HOUR, casual: 11 * HOUR },
  // cl 20.2(b), (c), 20.3
  beyondRoster: ['full_time', 'part_time'],
  overtime: {
    clause: '20.6',
    firstBand: 2 * HOUR,
    weekday: { label: 'Monday to Saturday', first: 'overtimeFirst', after: 'overtimeAfter' },
    saturday: { label: 'Monday to Saturday', first: 'overtimeFirst', after: 'overtimeAfter' },
    sunday: { label: 'Sunday', first: 'overtimeSunday' },
    publicHoliday: { label: 'public holiday', first: 'overtimePublicHoliday' },
  },
  // cl 21 Table 6
  windows: [
    {
      from: 22 * HOUR,
      to: 24 * HOUR,
      label: '10 pm to midnight, Monday to Friday',
      pays: { rate: 'evening' },
    },
    {
      from: 0,
      to: 6 * HOUR,
      label: 'Midnight to 6 am, Monday to Friday',
      pays: { rate: 'night' },
    },
  ],
  clauses: { ordinary: '15', casual: '11.2', penalties: '21' },
  casualMinimum: { minutes: 3 * HOUR, clause: '11.3', per: 'day' },
  sundayMinimum: { minutes: 4 * HOUR, clause: '20.5', onlyOvertime: true },
  mealBreak: {
    needed: (minutes) => minutes >= 5 * HOUR,
    clause: '14.1',
    consequence: 'Nobody can be required to work more than 5 hours without one (cl 14.5(c)).',
  },
  continuousClause: '13.6',
  dailyMinimum: {
    part_time: {
      minutes: 3 * HOUR,
      clause: '10.2',
      message: 'A part-time employee must be engaged for at least 3 hours in a row on a day.',
    },
  },
  weeklyDays: [
    {
      who: ['full_time', 'part_time'],
      days: 5,
      clause: '20.2, 20.3',
      message:
        'Work on more than 5 days in a week is overtime, unless the next week has ordinary hours on no more than 4 days.',
    },
  ],
};

export const MA000003 = interpreterFor(rules);
