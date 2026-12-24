import { CASUAL_LOADINGS, WEEKLY_HOURS } from './casual-loadings';

/**
 * Turns the Fair Work Commission's published rows for one classification into the schedule of
 * rates that applies to one kind of employment. Every rate comes from the Commission's rows. Only
 * two things are worked out, and `minimumBasis` says so when they are: an hourly rate from a
 * weekly or annual one, and a casual rate from the loading in the award's own text. Where neither
 * settles a figure, the schedule says so instead of guessing.
 */

export type AwardEmployment = 'full_time' | 'part_time' | 'casual' | 'fixed_term';

/** The Commission's own grouping of who a rate is for. */
export type AwardEmployeeKind =
  'adult' | 'junior' | 'apprentice' | 'adult_apprentice' | 'trainee' | 'cadet' | 'other';

export type AwardRateLine = {
  /** The Commission's wording, e.g. "Saturday" or "Monday to Friday - First 2 hours". */
  description: string;
  /** Per cent of the base rate, as published. */
  percent: number | null;
  /** Dollars per hour, as published for this classification. */
  hourly: string;
};

export type AwardRateGroup = { title: string; lines: AwardRateLine[] };

export type AwardAllowance = {
  name: string;
  amount: string;
  /** e.g. "per hour or part thereof", "per week". */
  frequency: string | null;
  clause: string | null;
};

/** Hourly rates for whole days, present only where the award publishes exactly one for each. */
export type AwardDayRates = {
  ordinary: string;
  saturday: string | null;
  sunday: string | null;
  publicHoliday: string | null;
};

export type AwardRateSchedule = {
  awardCode: string;
  classificationRef: string;
  employment: AwardEmployment;
  employeeKind: AwardEmployeeKind;
  /** The classification's base rate, before any casual loading. */
  baseHourly: string | null;
  baseWeekly: string | null;
  /** Set where the award publishes a salary for the year. Absent on schedules read before this. */
  baseAnnual?: string | null;
  /** The least this kind of employee can be paid for an ordinary hour. */
  minimumHourly: string | null;
  /** Where `minimumHourly` came from, in the Commission's words, for whoever checks it. */
  minimumBasis: string;
  groups: AwardRateGroup[];
  dayRates: AwardDayRates | null;
  allowances: AwardAllowance[];
  /** The date the rates came into force, and the day they were read. */
  operativeFrom: string | null;
  fetchedOn: string;
};

export type RawPayRate = {
  base_pay_rate_id?: string | null;
  base_rate?: number | null;
  base_rate_type?: string | null;
  calculated_rate?: number | null;
  calculated_rate_type?: string | null;
  employee_rate_type_code?: string | null;
  operative_from?: string | null;
};

export type RawPenalty = {
  clause_description?: string | null;
  penalty_description?: string | null;
  rate?: number | null;
  penalty_calculated_value?: number | null;
  base_pay_rate_id?: string | null;
};

export type RawAllowance = {
  allowance?: string | null;
  allowance_amount?: number | null;
  payment_frequency?: string | null;
  clauses?: string | null;
};

const KINDS: Record<string, AwardEmployeeKind> = {
  AD: 'adult',
  JN: 'junior',
  AP: 'apprentice',
  AA: 'adult_apprentice',
  // Extended training after a traineeship is on the same footing.
  TN: 'trainee',
  XT: 'trainee',
  CA: 'cadet',
};

export const EMPLOYEE_KIND_LABEL: Record<AwardEmployeeKind, string> = {
  adult: 'Adult',
  junior: 'Junior',
  apprentice: 'Apprentice',
  adult_apprentice: 'Adult apprentice',
  trainee: 'Trainee',
  cadet: 'Cadet',
  other: 'Other',
};

export const employeeKindOf = (code: string | null | undefined): AwardEmployeeKind =>
  KINDS[code ?? ''] ?? 'other';

/** The kind a saved classification was listed under: its label starts with it. */
export const employeeKindOfLabel = (label: string): AwardEmployeeKind =>
  (Object.entries(EMPLOYEE_KIND_LABEL).find(([, name]) => label.startsWith(`${name}: `))?.[0] as
    AwardEmployeeKind | undefined) ?? 'other';

const money = (value: number) => value.toFixed(2);

const CASUAL = /casual/i;
const PERMANENT = /(full|part)-?\s*time/i;
/** Groups that are not the ordinary day-worker table: paid on top of, or instead of, it. */
const NOT_ORDINARY = {
  test: (title: string) =>
    /overtime/i.test(title) || (/shift/i.test(title) && !/other than shift/i.test(title)),
};

const isFor = (title: string, employment: AwardEmployment) =>
  employment === 'casual' ? CASUAL.test(title) : PERMANENT.test(title) && !CASUAL.test(title);
/** A group that names the other kind of employment does not apply; one naming neither might. */
const isForOther = (title: string, employment: AwardEmployment) =>
  employment === 'casual' ? PERMANENT.test(title) && !CASUAL.test(title) : CASUAL.test(title);

/** The Commission's names for a rate of the same kind: "Weekly - NTW" is a trainee's weekly rate. */
const HOURLY = ['hourly', 'ordinary hourly', 'hourly - ntw'];
const WEEKLY = ['weekly', 'weekly - ntw'];

export type BaseRates = {
  hourly: string | null;
  weekly: string | null;
  annual: string | null;
  /** How `hourly` was reached when it was not published as an hourly rate. */
  workedOut: string | null;
};

/**
 * The base rate by the hour. Published where it can be; otherwise a weekly rate over the award's
 * full-time week, or a salary over 52 of those weeks, which never understates the hour.
 */
export function baseRates(rate: RawPayRate, awardCode?: string): BaseRates {
  const pairs = [
    [rate.base_rate, rate.base_rate_type],
    [rate.calculated_rate, rate.calculated_rate_type],
  ] as const;
  const of = (types: string[]) =>
    pairs.find(([value, kind]) => value && kind && types.includes(kind.trim().toLowerCase()))?.[0];
  const listed = awardCode ? WEEKLY_HOURS[awardCode] : undefined;
  const week = listed === undefined ? 38 : listed;
  const weekly = of(WEEKLY);
  const annual = of(['annual']);
  const published = of(HOURLY);
  const hourly =
    published ??
    (week === null ? null : weekly ? weekly / week : annual ? annual / 52 / week : null);
  return {
    hourly: hourly ? money(hourly) : null,
    weekly: weekly ? money(weekly) : null,
    annual: annual ? money(annual) : null,
    workedOut:
      published || !hourly
        ? null
        : weekly
          ? `The weekly rate over ${week} hours`
          : `The annual salary over 52 weeks of ${week} hours`,
  };
}

/** Rows that are not one ordinary hour for this person: a whole day or call, or someone's age. */
const NOT_AN_HOUR = /\b(half|full|quarter)[- ]day\b|\b\d+[- ]hour rate\b|\bper (day|call|week)\b/i;
const AN_AGE = /\b\d+ years\b|\bunder \d+\b/i;
const NOT_ORDINARY_TIME =
  /overtime|saturday|sunday|weekend|holiday|evening|night|afternoon|morning|shift|flying hour/i;

/**
 * The casual rate for an ordinary hour, from the database's own rows. A casual loading runs from
 * nothing, where the row is already a casual rate, to about a third; a figure outside that is not
 * an ordinary casual hour, so it is not offered as one.
 */
function casualLine(lines: AwardRateLine[], base: string | null): AwardRateLine | null {
  const found = lines
    .filter(
      ({ description }) =>
        !NOT_AN_HOUR.test(description) &&
        !AN_AGE.test(description) &&
        !NOT_ORDINARY_TIME.test(description),
    )
    .find(({ hourly }) => {
      if (!base) return false;
      const ratio = Number(hourly) / Number(base);
      return ratio >= 0.999 && ratio <= 1.35;
    });
  return found ?? null;
}

const exactly = (lines: AwardRateLine[], pattern: RegExp): string | null => {
  const found = lines.filter((line) => pattern.test(line.description.trim()));
  return found.length === 1 ? (found[0]?.hourly ?? null) : null;
};

export function buildRateSchedule(input: {
  awardCode: string;
  classificationRef: string;
  employment: AwardEmployment;
  payRate: RawPayRate;
  penalties: RawPenalty[];
  allowances: RawAllowance[];
  today: string;
}): AwardRateSchedule {
  const { employment, payRate } = input;
  const base = baseRates(payRate, input.awardCode);

  // A row with no dollar figure is one the Commission lists but does not apply at this level.
  const groups = new Map<string, AwardRateLine[]>();
  for (const row of input.penalties) {
    if (payRate.base_pay_rate_id && row.base_pay_rate_id !== payRate.base_pay_rate_id) continue;
    if (typeof row.penalty_calculated_value !== 'number') continue;
    const title = row.clause_description?.trim() || 'Rates';
    if (isForOther(title, employment)) continue;
    const lines = groups.get(title) ?? [];
    lines.push({
      description: row.penalty_description?.trim() || 'Rate',
      percent: row.rate ?? null,
      hourly: money(row.penalty_calculated_value),
    });
    groups.set(title, lines);
  }
  const ordered = [...groups.entries()]
    .map(([title, lines]) => ({
      title,
      lines: lines.sort((a, b) => Number(a.hourly) - Number(b.hourly)),
    }))
    // The ordinary table first, then overtime and shift work, then anything unlabelled.
    .sort(
      (a, b) =>
        Number(!isFor(a.title, employment)) - Number(!isFor(b.title, employment)) ||
        Number(NOT_ORDINARY.test(a.title)) - Number(NOT_ORDINARY.test(b.title)) ||
        a.title.localeCompare(b.title),
    );

  const ordinaryGroup = ordered.find(
    (group) => isFor(group.title, employment) && !NOT_ORDINARY.test(group.title),
  );
  const lowest = ordinaryGroup?.lines[0];
  const loading = CASUAL_LOADINGS[input.awardCode];
  const listed = [payRate.base_rate_type, payRate.calculated_rate_type].some((type) =>
    /^casual hourly$/i.test(type?.trim() ?? ''),
  )
    ? (/^casual hourly$/i.test(payRate.base_rate_type?.trim() ?? '')
        ? payRate.base_rate
        : payRate.calculated_rate) || null
    : null;

  let minimumHourly = base.hourly;
  let minimumBasis = base.workedOut ? `${base.workedOut}.` : 'The classification’s base rate.';
  let ordinary = ordinaryGroup && lowest ? lowest.hourly : null;
  if (employment === 'casual') {
    const line =
      ordinaryGroup && !NOT_AN_HOUR.test(ordinaryGroup.title)
        ? casualLine(ordinaryGroup.lines, base.hourly)
        : null;
    ordinary = line?.hourly ?? null;
    if (line) {
      minimumHourly = line.hourly;
      minimumBasis = `${ordinaryGroup?.title}: ${line.description}${
        line.percent ? ` (${line.percent}% of the base rate)` : ''
      }.`;
    } else if (listed) {
      minimumHourly = money(listed);
      minimumBasis = 'The casual hourly rate in the pay database.';
    } else if (loading && base.hourly) {
      minimumHourly = money(
        Math.round((Math.round(Number(base.hourly) * 100) * (100 + loading.percent)) / 100) / 100,
      );
      minimumBasis = `${base.workedOut ?? 'The base rate'}, plus the ${loading.percent}% casual loading in clause ${loading.clause} of the award.`;
    } else {
      minimumHourly = null;
      minimumBasis =
        'The pay database lists no casual rate by the hour for this classification. Check the award for how casuals are paid.';
    }
  } else if (!base.hourly) {
    minimumBasis =
      base.weekly || base.annual
        ? 'The pay database gives no hourly rate, and this award’s weekly or yearly rates do not convert to one. Check the award for the hourly rate.'
        : payRate.base_rate_type
          ? `This classification has a rate of another kind (${payRate.base_rate_type.toLowerCase()}), not an hourly one. Check the award.`
          : 'No minimum rate is published for this classification. Check the award.';
  }

  const dayRates: AwardDayRates | null =
    ordinaryGroup && ordinary
      ? {
          ordinary,
          saturday: exactly(ordinaryGroup.lines, /^saturday$/i),
          sunday: exactly(ordinaryGroup.lines, /^sunday(\s[-–—]\s.*)?$/i),
          publicHoliday: exactly(ordinaryGroup.lines, /^public holiday$/i),
        }
      : null;

  return {
    awardCode: input.awardCode,
    classificationRef: input.classificationRef,
    employment,
    employeeKind: employeeKindOf(payRate.employee_rate_type_code),
    baseHourly: base.hourly,
    baseWeekly: base.weekly,
    baseAnnual: base.annual,
    minimumHourly,
    minimumBasis,
    groups: ordered,
    dayRates,
    allowances: input.allowances.flatMap((row) =>
      row.allowance && typeof row.allowance_amount === 'number'
        ? [
            {
              name: row.allowance.trim(),
              amount: money(row.allowance_amount),
              frequency: row.payment_frequency?.trim() || null,
              clause: row.clauses?.trim() || null,
            },
          ]
        : [],
    ),
    operativeFrom: payRate.operative_from?.slice(0, 10) ?? null,
    fetchedOn: input.today,
  };
}

/** Day loadings relative to the ordinary rate, for costing a roster: Saturday 39.66 / 33.05. */
export function dayLoadings(rates: AwardDayRates | null): {
  saturday?: number;
  sunday?: number;
  publicHoliday?: number;
} {
  if (!rates) return {};
  const ordinary = Number(rates.ordinary);
  if (!(ordinary > 0)) return {};
  const ratio = (value: string | null) =>
    value ? Math.round((Number(value) / ordinary) * 10_000) / 10_000 : undefined;
  return {
    saturday: ratio(rates.saturday),
    sunday: ratio(rates.sunday),
    publicHoliday: ratio(rates.publicHoliday),
  };
}
