import type {
  AwardEmployment,
  AwardRateGroup,
  AwardRateSchedule,
} from '@/modules/hiring/award-rates';

import type {
  AwardInterpreter,
  AwardPay,
  AwardPayInput,
  AwardPayKind,
  AwardPayLine,
  AwardShift,
  AwardWarning,
} from './types';

/**
 * Works out pay under a modern award from a table of that award's rules (ADR-139). Each award
 * file says WHEN a rate applies, with the clause it comes from. No file holds a dollar figure:
 * those come from the Commission's pay database through the person's rate schedule, and a rate
 * that is not published there stops the calculation rather than being guessed.
 */

export const HOUR = 60;
const DAY = 24 * HOUR;

/** Where to find one rate in the Commission's rows, by the Commission's own wording. */
export type RateRow = {
  table: 'ordinary' | 'overtime';
  line: RegExp;
  /**
   * The award's own percentage of the minimum hourly rate for a casual, for awards where the
   * Commission publishes no overtime rows for casuals. Applied to the casual rates it does.
   */
  casualPercent?: number;
};

/** An overtime rate that steps up after the first hours on a day, or one flat rate. */
export type OvertimeRate = { label: string; first: string; after?: string };

type Minimum = { minutes: number; clause: string };

export type AwardRules = {
  code: string;
  name: string;
  textAsAt: string;
  applied: string[];
  notApplied: string[];
  /** Must include `ordinary`, `saturday`, `sunday` and `publicHoliday`. */
  rates: Record<string, RateRow>;
  /** Amounts from the award's allowances, by the Commission's name for them. */
  amounts?: Record<string, RegExp>;
  /** Most ordinary hours in a day; the rest is overtime. */
  dailyMax: { permanent: number; casual: number };
  /** One day a week that may be longer before overtime starts. */
  longDay?: { minutes: number };
  /** Ordinary hours fall inside these times; time outside them is overtime. 0 is Sunday. */
  span?: (weekday: number, tradesLate: boolean) => { from: number; to: number } | null;
  /** Said when time falls outside the usual span and the business has not said it trades late. */
  lateTradingHint?: { clause: string; message: string };
  /** Who is paid overtime for working past their rostered hours, not only past the daily limit. */
  beyondRoster: AwardEmployment[];
  overtime: {
    clause: string;
    /** Overtime on a day before the rate steps up. */
    firstBand: number;
    weekday: OvertimeRate;
    saturday: OvertimeRate;
    sunday: OvertimeRate;
    /** Absent where overtime on a public holiday is paid at the public holiday rate. */
    publicHoliday?: OvertimeRate;
  };
  /** Times of day, Monday to Friday, that pay ordinary hours more. */
  windows: {
    from: number;
    to: number;
    label: string;
    /** A rate that replaces the ordinary one, or an amount added for each hour or part hour. */
    pays: { rate: string } | { amount: string };
  }[];
  clauses: { ordinary: string; casual: string; penalties: string };
  /** The least a casual is paid for, each time they attend or for the whole day. */
  casualMinimum: Minimum & { per: 'shift' | 'day' };
  holidayMinimum?: { permanent: Minimum; casual: Minimum };
  /** The least paid for a shift on a Sunday, or for one that is all overtime. */
  sundayMinimum?: Minimum & { onlyOvertime: boolean };
  /** The least paid for overtime on a Saturday after a full week, Monday to Friday. */
  saturdayAfterFullWeek?: Minimum & { weekMinutes: number };
  mealBreak: {
    /** Whether a shift of this many paid minutes needs an unpaid meal break. */
    needed: (minutes: number) => boolean;
    clause: string;
    consequence: string;
  };
  split?: {
    clause: string;
    label: string;
    spread?: Minimum;
    /** The amounts owed on a broken day: which shift earns which amount. */
    amounts: (day: { start: number; end: number; minutes: number }[]) => {
      index: number;
      amount: string;
    }[];
  };
  /** Where a day's ordinary hours must be worked in one stretch. */
  continuousClause?: string;
  dailyMinimum: Partial<Record<AwardEmployment, Minimum & { message: string }>>;
  casualDayWarning?: { clause: string; message: string };
  partTimeDayMax?: { clause: string; message: string };
  under18ShiftMax?: Minimum;
  betweenDays?: Minimum & { casuals: boolean; message: string };
  weeklyDays: { clause: string; who: AwardEmployment[]; days: number; message: string }[];
};

/** 38 hours a week, averaged over the roster cycle, in every award written down here. */
const WEEKLY_ORDINARY = 38 * HOUR;
const MEAL_BREAK_MINUTES = 30;

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
const dateOf = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);
/** 0 is Sunday. */
const weekdayOf = (day: number) => new Date(day * 86_400_000).getUTCDay();
/** Weeks start on a Monday; day 0 of the epoch was a Thursday. */
const weekOf = (day: number) => Math.floor((day + 3) / 7);
const clock = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return (hour ?? 0) * HOUR + (minute ?? 0);
};
const toCents = (amount: string) => {
  const [whole = '0', fraction = ''] = amount.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
};
const hours = (minutes: number) => `${Number((minutes / HOUR).toFixed(2))}h`;

const lineIn = (group: AwardRateGroup | undefined, pattern: RegExp): string | null => {
  const found =
    group?.lines.filter((line) => pattern.test(line.description.trim().replace(/\s+/g, ' '))) ?? [];
  return found.length === 1 ? (found[0]?.hourly ?? null) : null;
};

/** Shift workers are paid from their own tables, which these rules do not cover. */
const forShiftWorkers = (title: string) =>
  /shift\s?work/i.test(title) && !/other than shift\s?workers/i.test(title);

export type FoundRates = Record<string, string | null>;

/**
 * Finds each rate the rules need in the Commission's rows. Returns the names of any that are
 * missing instead of filling them in. Amounts that are missing come back as null, because the
 * hours themselves can still be paid.
 */
export function findRates(
  rules: AwardRules,
  schedule: AwardRateSchedule,
): FoundRates | { missing: string[] } {
  const group = (pattern: RegExp) =>
    schedule.groups.find((each) => pattern.test(each.title) && !forShiftWorkers(each.title));
  const tables = {
    ordinary: group(/ordinary and penalty rates/i),
    overtime: group(/overtime rates/i),
  };
  // The published casual rate with the highest percentage carries the least rounding. Working
  // from it, not from the base rate, keeps to the cent for juniors, whose base rate is rounded.
  const [highest] = [...(tables.ordinary?.lines ?? [])]
    .filter((line) => line.percent)
    .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0));
  const atPercent = (percent: number) =>
    highest?.percent
      ? (Math.round((toCents(highest.hourly) * percent) / highest.percent) / 100).toFixed(2)
      : null;
  const found: FoundRates = {};
  for (const [name, row] of Object.entries(rules.rates)) {
    const table = tables[row.table];
    found[name] =
      !table && schedule.employment === 'casual' && row.casualPercent
        ? atPercent(row.casualPercent)
        : lineIn(table, row.line);
  }
  const missing = Object.entries(found).flatMap(([name, value]) => (value === null ? [name] : []));
  if (missing.length > 0) return { missing };
  for (const [name, pattern] of Object.entries(rules.amounts ?? {})) {
    found[name] = schedule.allowances.find((item) => pattern.test(item.name))?.amount ?? null;
  }
  return found;
}

const isMissing = (found: FoundRates | { missing: string[] }): found is { missing: string[] } =>
  Array.isArray(found.missing);

type Piece = {
  shift: AwardShift;
  /** Wall-clock minutes since the epoch day. */
  from: number;
  to: number;
};

/** The time actually worked in a shift: its span, less the unpaid break, taken mid-shift. */
function workedPieces(shift: AwardShift): { start: number; end: number; pieces: Piece[] } {
  const start = dayNumber(shift.date) * DAY + clock(shift.startTime);
  const length = clock(shift.endTime) - clock(shift.startTime);
  // Real elapsed time when given: across a daylight-saving change, wall-clock times would pay
  // an hour too much or too little.
  const end = start + (shift.elapsedMinutes ?? (length <= 0 ? length + DAY : length));
  const unpaid = Math.max(0, Math.min(shift.unpaidBreakMinutes, end - start));
  if (unpaid === 0) return { start, end, pieces: [{ shift, from: start, to: end }] };
  // The award leaves the time of the break to the roster; without one, assume the middle.
  const breakFrom = Math.round((start + end - unpaid) / 2);
  return {
    start,
    end,
    pieces: [
      { shift, from: start, to: breakFrom },
      { shift, from: breakFrom + unpaid, to: end },
    ].filter((piece) => piece.to > piece.from),
  };
}

function payUnder(rules: AwardRules, input: AwardPayInput): AwardPay {
  const { employment, schedule, shifts } = input;
  const casual = employment === 'casual';
  const tradesLate = input.tradesLate ?? false;
  const warnings: AwardWarning[] = [];
  const lines: AwardPayLine[] = [];

  const found = findRates(rules, schedule);
  if (isMissing(found)) {
    warnings.push({
      shiftId: null,
      clause: 'Pay database',
      message: `The pay database does not list every rate this award needs for this classification (${found.missing.join(', ')}), so pay under the award was not worked out.`,
    });
    return { lines, minimumCents: 0, costCents: 0, costByShift: {}, warnings };
  }
  // Every name used below is one of `rules.rates`, which are all present by now.
  const rate = (name: string) => found[name] ?? '0.00';

  // Minutes are grouped as they are found, so each shift gets one line per rate.
  const tally = new Map<string, AwardPayLine>();
  const add = (
    shift: AwardShift,
    kind: AwardPayKind,
    label: string,
    minutes: number,
    amount: string,
    clause: string,
  ) => {
    if (minutes <= 0) return;
    const key = `${shift.id}|${kind}|${label}`;
    const line = tally.get(key) ?? {
      shiftId: shift.id,
      kind,
      label,
      minutes: 0,
      rate: amount,
      cents: 0,
      costCents: 0,
      clause,
    };
    line.minutes = (line.minutes ?? 0) + minutes;
    tally.set(key, line);
  };

  const ordered = [...shifts].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime),
  );
  const worked = ordered.map((shift) => ({ shift, ...workedPieces(shift) }));

  const spanOn = (weekday: number) =>
    rules.span ? rules.span(weekday, tradesLate) : { from: 0, to: DAY };
  /** Cuts a piece wherever the rate can change: midnight, the penalty windows and the span. */
  const atBoundaries = (piece: Piece): Piece[] => {
    const cuts: Piece[] = [];
    let from = piece.from;
    while (from < piece.to) {
      const day = Math.floor(from / DAY);
      const span = spanOn(weekdayOf(day));
      const edges = [
        ...rules.windows.flatMap((window) => [window.from, window.to]),
        ...(span ? [span.from, span.to] : []),
        DAY,
      ].map((edge) => day * DAY + edge);
      const to = Math.min(piece.to, ...edges.filter((edge) => edge > from));
      cuts.push({ ...piece, from, to });
      from = to;
    }
    return cuts;
  };

  // The day in each week that may run longer before overtime: the longest one worked.
  const longDays = new Set<string>();
  if (rules.longDay) {
    const totals = new Map<string, number>();
    for (const { shift, pieces } of worked) {
      const minutes = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0);
      totals.set(shift.date, (totals.get(shift.date) ?? 0) + minutes);
    }
    const longest = new Map<number, { date: string; minutes: number }>();
    for (const [date, minutes] of totals) {
      const week = weekOf(dayNumber(date));
      if (minutes > (longest.get(week)?.minutes ?? 0)) longest.set(week, { date, minutes });
    }
    for (const { date } of longest.values()) longDays.add(date);
  }
  const dailyMax = (date: string) =>
    rules.longDay && longDays.has(date)
      ? rules.longDay.minutes
      : casual
        ? rules.dailyMax.casual
        : rules.dailyMax.permanent;
  const rostered = rules.beyondRoster.includes(employment)
    ? input.rosteredMinutesByDate
    : undefined;
  const dayLimit = (date: string) =>
    rostered ? Math.min(dailyMax(date), rostered[date] ?? 0) : dailyMax(date);

  const weeklyMax = WEEKLY_ORDINARY * Math.max(1, input.weeks);
  const dayOrdinary = new Map<string, number>();
  const dayOvertime = new Map<string, number>();
  let cycleOrdinary = 0;
  /** Minutes in each penalty window that adds an amount, per shift and window. */
  const windowMinutes = new Map<string, number>();
  const holidayMinutes = new Map<string, number>();
  const workedMinutes = new Map<string, number>();
  const overtimeMinutes = new Map<string, number>();
  const weekdayMinutes = new Map<number, number>();
  const pastTrading = new Set<string>();
  const count = <K>(map: Map<K, number>, key: K, minutes: number) =>
    map.set(key, (map.get(key) ?? 0) + minutes);

  for (const { shift, pieces } of worked) {
    for (const cut of pieces.flatMap(atBoundaries)) {
      let from = cut.from;
      while (from < cut.to) {
        const day = Math.floor(from / DAY);
        const weekday = weekdayOf(day);
        const minuteOfDay = from - day * DAY;
        const holiday = input.publicHolidays.has(dateOf(day));
        const usedToday = dayOrdinary.get(shift.date) ?? 0;
        const overToday = dayOvertime.get(shift.date) ?? 0;
        const spanToday = spanOn(weekday);
        const inSpan = !!spanToday && minuteOfDay >= spanToday.from && minuteOfDay < spanToday.to;
        const room = inSpan
          ? Math.min(dayLimit(shift.date) - usedToday, weeklyMax - cycleOrdinary)
          : 0;
        const isOvertime = room <= 0;
        // Overtime moves from the first band to the second within each day.
        const inFirstBand = overToday < rules.overtime.firstBand;
        const bandLeft =
          isOvertime && inFirstBand ? rules.overtime.firstBand - overToday : Infinity;
        const span = Math.min(cut.to - from, isOvertime ? bandLeft : room);
        count(workedMinutes, shift.id, span);
        if (isOvertime) count(overtimeMinutes, shift.id, span);
        if (weekday >= 1 && weekday <= 5) count(weekdayMinutes, weekOf(day), span);
        if (holiday) count(holidayMinutes, shift.id, span);
        if (!inSpan && rules.lateTradingHint && !tradesLate && !holiday) {
          const late = rules.span?.(weekday, true);
          if (late && minuteOfDay >= late.from && minuteOfDay < late.to) pastTrading.add(shift.id);
        }

        const overtimeRate = holiday
          ? rules.overtime.publicHoliday
          : weekday === 0
            ? rules.overtime.sunday
            : weekday === 6
              ? rules.overtime.saturday
              : rules.overtime.weekday;
        if (isOvertime && overtimeRate) {
          const { label, first, after } = overtimeRate;
          const band = rules.overtime.firstBand / HOUR;
          add(
            shift,
            'overtime',
            `Overtime, ${label}${after ? `, ${inFirstBand ? 'first' : 'after'} ${band} hours` : ''}`,
            span,
            rate(after && !inFirstBand ? after : first),
            rules.overtime.clause,
          );
        } else if (holiday) {
          add(
            shift,
            'publicHoliday',
            'Public holiday',
            span,
            rate('publicHoliday'),
            rules.clauses.penalties,
          );
        } else if (weekday === 6) {
          add(shift, 'saturday', 'Saturday', span, rate('saturday'), rules.clauses.penalties);
        } else if (weekday === 0) {
          add(shift, 'sunday', 'Sunday', span, rate('sunday'), rules.clauses.penalties);
        } else {
          const at = rules.windows.findIndex(
            (window) => minuteOfDay >= window.from && minuteOfDay < window.to,
          );
          const window = rules.windows[at];
          if (window && 'rate' in window.pays) {
            const { pays, label } = window;
            add(shift, 'loading', label, span, rate(pays.rate), rules.clauses.penalties);
          } else {
            add(
              shift,
              'ordinary',
              'Ordinary hours',
              span,
              rate('ordinary'),
              casual ? rules.clauses.casual : rules.clauses.ordinary,
            );
            if (window) count(windowMinutes, `${shift.id}|${at}`, span);
          }
        }

        if (isOvertime) dayOvertime.set(shift.date, overToday + span);
        else {
          dayOrdinary.set(shift.date, usedToday + span);
          cycleOrdinary += span;
        }
        from += span;
      }
    }
  }

  const scaled = (() => {
    // Someone paid above the award keeps that margin on every rate; nobody is costed below it.
    const award = toCents(rate('ordinary'));
    const agreed = input.agreedHourly ? toCents(input.agreedHourly) : award;
    return Math.max(10_000, Math.round((agreed * 10_000) / award));
  })();
  const flat: AwardPayLine[] = [];
  const flatLine = (
    shift: AwardShift,
    kind: AwardPayKind,
    label: string,
    times: number,
    amount: string,
    clause: string,
  ) =>
    flat.push({
      shiftId: shift.id,
      kind,
      label,
      minutes: null,
      rate: amount,
      cents: times * toCents(amount),
      costCents: times * toCents(amount),
      clause,
    });
  const warn = (shiftId: string | null, clause: string, message: string) =>
    warnings.push({ shiftId, clause, message });

  const minutesOf = (shift: AwardShift) => workedMinutes.get(shift.id) ?? 0;
  const lastOfDay = new Map(worked.map((item) => [item.shift.date, item.shift.id]));
  const dayTotal = new Map<string, number>();
  for (const { shift } of worked) count(dayTotal, shift.date, minutesOf(shift));

  for (const { shift, start, end } of worked) {
    const minutes = minutesOf(shift);
    for (const [at, window] of rules.windows.entries()) {
      const late = windowMinutes.get(`${shift.id}|${at}`);
      if (!late || !('amount' in window.pays)) continue;
      const amount = found[window.pays.amount];
      const clause = rules.clauses.penalties;
      if (amount) {
        flatLine(shift, 'loading', window.label, Math.ceil(late / HOUR), amount, clause);
      } else {
        const when = window.label.split(',')[0] ?? window.label;
        warn(
          shift.id,
          clause,
          `The extra amount for ${when.charAt(0).toLowerCase()}${when.slice(1)} is not in the pay database, so it was left out.`,
        );
      }
    }

    // Only the largest minimum counts, and only for the time it adds to what was worked.
    const day = dayNumber(shift.date);
    const allOvertime = minutes > 0 && overtimeMinutes.get(shift.id) === minutes;
    const firstLine = [...tally.values()].find((line) => line.shiftId === shift.id);
    const paidAt = firstLine?.rate ?? rate('ordinary');
    const minimums: (Minimum & { label: string; worked: number; rate: string })[] = [];
    const holidayMinimum = rules.holidayMinimum?.[casual ? 'casual' : 'permanent'];
    if (holidayMinimum && (holidayMinutes.get(shift.id) ?? 0) > 0) {
      minimums.push({
        ...holidayMinimum,
        label: 'Public holiday minimum',
        worked: minutes,
        rate: rate('publicHoliday'),
      });
    } else {
      const { sundayMinimum, saturdayAfterFullWeek, casualMinimum } = rules;
      if (
        sundayMinimum &&
        weekdayOf(day) === 0 &&
        (allOvertime || (minutes > 0 && !sundayMinimum.onlyOvertime))
      ) {
        minimums.push({ ...sundayMinimum, label: 'Sunday minimum', worked: minutes, rate: paidAt });
      }
      if (
        saturdayAfterFullWeek &&
        weekdayOf(day) === 6 &&
        allOvertime &&
        (weekdayMinutes.get(weekOf(day)) ?? 0) >= saturdayAfterFullWeek.weekMinutes
      ) {
        minimums.push({
          ...saturdayAfterFullWeek,
          label: 'Saturday overtime minimum',
          worked: minutes,
          rate: paidAt,
        });
      }
      const perDay = casualMinimum.per === 'day';
      if (casual && minutes > 0 && (!perDay || lastOfDay.get(shift.date) === shift.id)) {
        minimums.push({
          ...casualMinimum,
          label: 'Casual minimum',
          worked: perDay ? (dayTotal.get(shift.date) ?? minutes) : minutes,
          rate: paidAt,
        });
      }
    }
    const [owed] = minimums
      .filter((minimum) => minimum.minutes > minimum.worked)
      .sort((a, b) => b.minutes - b.worked - (a.minutes - a.worked));
    if (owed) {
      add(
        shift,
        'minimumPayment',
        `${owed.label} of ${hours(owed.minutes)}`,
        owed.minutes - owed.worked,
        owed.rate,
        owed.clause,
      );
    }

    if (rules.mealBreak.needed(minutes) && shift.unpaidBreakMinutes < MEAL_BREAK_MINUTES) {
      warn(
        shift.id,
        rules.mealBreak.clause,
        `A shift of ${hours(minutes)} needs an unpaid meal break of at least 30 minutes. ${rules.mealBreak.consequence}`,
      );
    }
    if (input.under18 && rules.under18ShiftMax && end - start > rules.under18ShiftMax.minutes) {
      warn(
        shift.id,
        rules.under18ShiftMax.clause,
        `An employee under 18 must not be required to work more than ${rules.under18ShiftMax.minutes / HOUR} hours in a shift.`,
      );
    }
    if (casual && rules.casualDayWarning && minutes > rules.dailyMax.casual) {
      warn(shift.id, rules.casualDayWarning.clause, rules.casualDayWarning.message);
    }
    if (rules.lateTradingHint && pastTrading.has(shift.id)) {
      warn(shift.id, rules.lateTradingHint.clause, rules.lateTradingHint.message);
    }
  }

  // Day by day: broken days, shortest and longest days, and the gap before the next start.
  const byDate = new Map<string, typeof worked>();
  for (const item of worked)
    byDate.set(item.shift.date, [...(byDate.get(item.shift.date) ?? []), item]);
  for (const [date, day] of byDate) {
    const first = day[0];
    const last = day[day.length - 1];
    if (!first || !last) continue;
    const total = dayTotal.get(date) ?? 0;
    const holiday = input.publicHolidays.has(date);
    if (day.length > 1 && rules.continuousClause) {
      warn(
        first.shift.id,
        rules.continuousClause,
        'Ordinary hours on a day must be worked in one stretch, apart from breaks.',
      );
    }
    if (!casual && day.length > 1 && rules.split) {
      const { split } = rules;
      const owed = split.amounts(
        day.map((item) => ({ start: item.start, end: item.end, minutes: minutesOf(item.shift) })),
      );
      for (const { index, amount } of owed) {
        const shift = day[index]?.shift;
        const value = found[amount];
        if (shift && value) flatLine(shift, 'allowance', split.label, 1, value, split.clause);
      }
      if (owed.some(({ amount }) => !found[amount])) {
        warn(
          first.shift.id,
          split.clause,
          'The split shift allowance is not in the pay database, so it was left out.',
        );
      }
      if (split.spread && last.end - first.start > split.spread.minutes) {
        warn(
          first.shift.id,
          split.spread.clause,
          `The spread of a broken working day must not be more than ${split.spread.minutes / HOUR} hours.`,
        );
      }
    }
    const least = rules.dailyMinimum[employment];
    if (least && total < least.minutes && !(employment === 'full_time' && holiday)) {
      warn(first.shift.id, least.clause, least.message);
    }
    if (employment === 'part_time' && rules.partTimeDayMax && total > rules.dailyMax.permanent) {
      warn(first.shift.id, rules.partTimeDayMax.clause, rules.partTimeDayMax.message);
    }
  }
  const { betweenDays } = rules;
  if (betweenDays && (!casual || betweenDays.casuals)) {
    for (let index = 1; index < worked.length; index += 1) {
      const before = worked[index - 1];
      const next = worked[index];
      if (!before || !next || before.shift.date === next.shift.date) continue;
      if (next.start - before.end < betweenDays.minutes) {
        warn(next.shift.id, betweenDays.clause, betweenDays.message);
      }
    }
  }
  for (const limit of rules.weeklyDays) {
    if (limit.who.includes(employment) && input.weeks === 1 && byDate.size > limit.days) {
      warn(null, limit.clause, limit.message);
    }
  }

  let minimumCents = 0;
  let costCents = 0;
  const costByShift: Record<string, number> = {};
  const settle = (line: AwardPayLine, cost: number) => {
    line.costCents = cost;
    minimumCents += line.cents;
    costCents += cost;
    costByShift[line.shiftId] = (costByShift[line.shiftId] ?? 0) + cost;
    lines.push(line);
  };
  for (const line of tally.values()) {
    const base = (line.minutes ?? 0) * toCents(line.rate);
    line.cents = Math.round(base / HOUR);
    settle(line, Math.round((base * scaled) / (HOUR * 10_000)));
  }
  // Flat amounts are the award's own figures and do not grow with an above-award rate.
  for (const line of flat) settle(line, line.cents);
  const position = new Map(ordered.map((shift, index) => [shift.id, index]));
  lines.sort((a, b) => (position.get(a.shiftId) ?? 0) - (position.get(b.shiftId) ?? 0));
  return { lines, minimumCents, costCents, costByShift, warnings };
}

/** An interpreter for the award those rules describe. */
export const interpreterFor = (rules: AwardRules): AwardInterpreter => ({
  code: rules.code,
  name: rules.name,
  textAsAt: rules.textAsAt,
  applied: rules.applied,
  notApplied: rules.notApplied,
  missingRates: (schedule) => {
    const found = findRates(rules, schedule);
    return isMissing(found) ? found.missing : [];
  },
  pay: (input) => payUnder(rules, input),
});
