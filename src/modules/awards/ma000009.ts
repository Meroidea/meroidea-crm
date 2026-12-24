import { HOUR, interpreterFor, type AwardRules } from './engine';

/**
 * Hospitality Industry (General) Award 2020 (MA000009), from the Fair Work Commission's
 * consolidated text incorporating all amendments up to and including 1 July 2026.
 */
const rules: AwardRules = {
  code: 'MA000009',
  name: 'Hospitality Industry (General) Award 2020',
  textAsAt: '2026-07-01',
  applied: [
    'Saturday, Sunday and public holiday rates.',
    'The extra amount for each hour from 7 pm to 7 am, Monday to Friday.',
    'Overtime over 11.5 hours a day (12 for casuals) or 38 hours a week, and for part-timers past their rostered hours.',
    'Split shift allowance, the casual minimum of 2 hours, and the public holiday minimum.',
  ],
  notApplied: [
    'Work on a rostered or accrued day off (cl 28.2(d), (e)): those days are not recorded.',
    'Limits counted over four weeks: days over 10 hours and days off (cl 15.1(c), (d), 15.2(c), (d)).',
    'Meal, tool, clothing and overnight stay allowances (cl 26), and the extra pay when a meal break is not given (cl 16.5, 16.6).',
    'The leave-instead arrangement for public holidays (cl 29.4(d)) and Christmas Day on a weekend (cl 29.4(f), (g)).',
    'Loaded rates and annualised wage arrangements, remote catering (cl 15.3), and apprentice conditions (cl 12).',
  ],
  rates: {
    ordinary: { table: 'ordinary', line: /^ordinary hours$/i },
    saturday: { table: 'ordinary', line: /^saturday$/i },
    sunday: { table: 'ordinary', line: /^sunday$/i },
    publicHoliday: { table: 'ordinary', line: /^public holidays?$/i },
    overtimeWeekdayFirst: {
      table: 'overtime',
      line: /^monday to friday\s[-–—]\sfirst 2 hours$/i,
    },
    overtimeWeekdayAfter: {
      table: 'overtime',
      line: /^monday to friday\s[-–—]\safter 2 hours$/i,
    },
    overtimeWeekend: { table: 'overtime', line: /^weekends( and rostered days off)?$/i },
  },
  amounts: {
    evening: /^penalty.*7\.00 pm to midnight/i,
    night: /^penalty.*midnight to 7\.00 am/i,
    splitShort: /^split shift allowance.*2 hours and up to 3 hours/i,
    splitLong: /^split shift allowance.*more than 3 hours/i,
  },
  // cl 15.1(c)(ii), 15.2(b), 10.13(b)(ii) for permanents; cl 11.2(a), 11.4 for casuals.
  dailyMax: { permanent: 11.5 * HOUR, casual: 12 * HOUR },
  // cl 10.13(b)(iii)
  beyondRoster: ['part_time'],
  overtime: {
    clause: '28.4',
    // cl 28.4 Table 13, with each day standing alone (cl 28.3).
    firstBand: 2 * HOUR,
    weekday: {
      label: 'Monday to Friday',
      first: 'overtimeWeekdayFirst',
      after: 'overtimeWeekdayAfter',
    },
    saturday: { label: 'weekend', first: 'overtimeWeekend' },
    sunday: { label: 'weekend', first: 'overtimeWeekend' },
    // Table 13 has no public holiday row and its note sends public holiday work to clause 29.
  },
  // cl 29.2 Table 14
  windows: [
    {
      from: 19 * HOUR,
      to: 24 * HOUR,
      label: '7 pm to midnight, per hour or part',
      pays: { amount: 'evening' },
    },
    {
      from: 0,
      to: 7 * HOUR,
      label: 'Midnight to 7 am, per hour or part',
      pays: { amount: 'night' },
    },
  ],
  clauses: { ordinary: '18', casual: '11.1', penalties: '29.2' },
  casualMinimum: { minutes: 2 * HOUR, clause: '11.3', per: 'shift' },
  holidayMinimum: {
    permanent: { minutes: 4 * HOUR, clause: '29.4(a)' },
    casual: { minutes: 2 * HOUR, clause: '29.4(b)' },
  },
  mealBreak: {
    // From 5 to 6 hours the break is the employee's to ask for (cl 16.4).
    needed: (minutes) => minutes > 6 * HOUR,
    clause: '16.2',
    consequence:
      'If it is not given, half the ordinary rate extra is owed from 6 hours after starting (cl 16.5, 16.6).',
  },
  split: {
    clause: '26.14',
    label: 'Split shift allowance',
    spread: { minutes: 12 * HOUR, clause: '15.1(c)(v), 15.2(e)' },
    // One amount a day, set by the longest gap between that day's shifts.
    amounts: (day) => {
      const gaps = day.slice(1).map((next, at) => next.start - (day[at]?.end ?? next.start));
      const longest = Math.max(0, ...gaps);
      if (longest > 3 * HOUR) return [{ index: 0, amount: 'splitLong' }];
      return longest >= 2 * HOUR ? [{ index: 0, amount: 'splitShort' }] : [];
    },
  },
  dailyMinimum: {
    part_time: {
      minutes: 3 * HOUR,
      clause: '15.2(a)',
      message: 'A part-time employee works at least 3 ordinary hours on a day they work.',
    },
    full_time: {
      minutes: 6 * HOUR,
      clause: '15.1(c)(i)',
      message: 'A full-time employee works at least 6 ordinary hours on a day they work.',
    },
  },
  casualDayWarning: {
    clause: '11.2(a)',
    message: 'A casual may be engaged for at most 12 hours a day or shift; the rest is overtime.',
  },
  partTimeDayMax: {
    clause: '15.2(b)',
    message:
      'A part-time employee must not be rostered for more than 11.5 ordinary hours in a day.',
  },
  under18ShiftMax: { minutes: 10 * HOUR, clause: '13.3' },
  betweenDays: {
    minutes: 10 * HOUR,
    clause: '15.5(e)',
    casuals: false,
    message:
      'There must be at least 10 hours between finishing work one day and starting the next.',
  },
  weeklyDays: [
    {
      who: ['part_time'],
      days: 5,
      clause: '10.7(b)',
      message: 'A part-time employee must have 2 days off each week.',
    },
  ],
};

export const MA000009 = interpreterFor(rules);
