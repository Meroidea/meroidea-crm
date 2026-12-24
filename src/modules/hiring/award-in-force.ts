import type { AwardRateSchedule } from './award-rates';
import {
  ADULT_AGE,
  ageAt,
  ageProblem,
  classificationsFor,
  juniorBand,
  monthsBetween,
} from './award-choice';
import type { AwardEmployeeKind } from './award-rates';
import type { EmploymentType } from './compliance';

/*
 * Which award rates apply to someone on a day, and what they are paid because of it (ADR-140).
 * Pure, so the profile, the roster and payroll can never disagree about a rate.
 */

export type AwardRateReason = 'first_read' | 'award_change' | 'birthday' | 'confirmed';

export type AwardRateRow = {
  contractId: string;
  awardCode: string;
  awardName: string;
  classificationRef: string;
  classification: string;
  schedule: AwardRateSchedule;
  effectiveFrom: string;
  reason: AwardRateReason;
  createdAt: Date;
};

export type PayTermsInForce = {
  id: string;
  employmentType: EmploymentType;
  payBasis: 'hourly' | 'annual';
  payRate: string;
  awardCode: string | null;
  awardName: string | null;
  classification: string | null;
  classificationRef: string | null;
  belowMinimumReason: string | null;
  rateSchedule: AwardRateSchedule | null;
};

/**
 * The newest rates that apply by `day`. An award increase starts with the first full pay period
 * on or after its date, so inside a pay period it is judged by the day the period began. A
 * birthday moves someone up on the day itself.
 */
export function awardRatesOn<T extends AwardRateRow>(
  rows: T[],
  contractId: string,
  day: string,
  periodStart: string = day,
): T | null {
  return (
    rows
      .filter(
        (row) =>
          row.contractId === contractId &&
          row.effectiveFrom <= (row.reason === 'award_change' ? periodStart : day),
      )
      .sort(
        (a, b) =>
          b.effectiveFrom.localeCompare(a.effectiveFrom) ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )[0] ?? null
  );
}

const cents = (amount: string) => Math.round(Number(amount) * 100);

/**
 * The hourly rate someone is paid: what they agreed, or the award's minimum once that is higher.
 * Left alone where a lower rate was agreed for a recorded reason, such as a supported wage.
 */
export function hourlyRateNow(
  terms: Pick<PayTermsInForce, 'employmentType' | 'payBasis' | 'payRate' | 'belowMinimumReason'>,
  schedule: AwardRateSchedule | null,
): { rate: string; raised: boolean } {
  const minimum = schedule?.minimumHourly;
  const raised =
    terms.employmentType !== 'contractor' &&
    terms.payBasis === 'hourly' &&
    !terms.belowMinimumReason &&
    !!minimum &&
    cents(minimum) > cents(terms.payRate);
  return raised ? { rate: minimum, raised } : { rate: terms.payRate, raised: false };
}

/** An agreement with the award rates and the pay of a given day in place of the ones it began with. */
export function withRatesOn<T extends PayTermsInForce>(
  terms: T,
  rows: AwardRateRow[],
  day: string,
  periodStart: string = day,
): T {
  const row = awardRatesOn(rows, terms.id, day, periodStart);
  const schedule = row?.schedule ?? terms.rateSchedule;
  return {
    ...terms,
    ...(row && {
      awardCode: row.awardCode,
      awardName: row.awardName,
      classification: row.classification,
      classificationRef: row.classificationRef,
    }),
    rateSchedule: schedule,
    payRate: hourlyRateNow(terms, schedule).rate,
  };
}

/** Rates that would pay or show the same. The day they were read is not a difference. */
export function sameRates(a: AwardRateSchedule | null, b: AwardRateSchedule | null): boolean {
  const comparable = (schedule: AwardRateSchedule | null) =>
    schedule &&
    JSON.stringify([
      schedule.classificationRef,
      schedule.employment,
      schedule.baseHourly,
      schedule.baseWeekly,
      schedule.baseAnnual ?? null,
      schedule.minimumHourly,
      schedule.dayRates && [
        schedule.dayRates.ordinary,
        schedule.dayRates.saturday,
        schedule.dayRates.sunday,
        schedule.dayRates.publicHoliday,
      ],
      schedule.groups.map((group) => [
        group.title,
        ...group.lines.map((line) => `${line.description}|${line.percent}|${line.hourly}`).sort(),
      ]),
      schedule.allowances.map((item) => `${item.name}|${item.amount}|${item.frequency}`).sort(),
    ]);
  return comparable(a) === comparable(b);
}

type Level = { ref: string; label: string; kind: AwardEmployeeKind };

/** A level's own name, without the "Junior:" in front or the age it is for. */
function levelParts(label: string): string[] {
  return label
    .replace(/^[^:—]+: /, '')
    .replace(/ \(with all-purpose allowances\)$/, '')
    .split(' — ')
    .filter((part) => {
      const band = juniorBand(part);
      return band.oldest === null && band.youngest === null && band.service === null;
    })
    .map((part) => part.trim().toLowerCase());
}

export type LevelMove =
  | { to: 'stay' }
  | { to: 'level'; level: Level; since: string }
  /** Their rate has to change, but which level comes next needs a person to say. */
  /** `since`: the day they outgrew it, when that is known. */
  | { to: 'ask'; why: string; since: string | null };

const addMonths = (day: string, months: number) => {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
};

/** The most recent birthday by `day`. Someone born on 29 February turns a year older on 1 March. */
function lastBirthday(dateOfBirth: string, day: string): string {
  const on = (year: number) =>
    new Date(Date.UTC(year, Number(dateOfBirth.slice(5, 7)) - 1, Number(dateOfBirth.slice(8, 10))))
      .toISOString()
      .slice(0, 10);
  const year = Number(day.slice(0, 4));
  return on(year) <= day ? on(year) : on(year - 1);
}

/**
 * Whether someone on a junior rate has outgrown it, and the level that replaces it: the same job
 * at their new age, or the adult rate once no junior one covers them. Two levels with the same
 * name and different rates can't be told apart from here, so an admin is asked.
 */
export function moveForAge(
  current: Level,
  levels: Level[],
  person: { dateOfBirth: string | null; workingSince: string },
  day: string,
): LevelMove {
  if (current.kind !== 'junior') return { to: 'stay' };
  const age = ageAt(person.dateOfBirth, day);
  if (age === null || !person.dateOfBirth) {
    return {
      to: 'ask',
      why: 'They are on a junior rate, but no date of birth is recorded.',
      since: null,
    };
  }
  const service = Math.max(0, monthsBetween(person.workingSince, day));
  if (!ageProblem(current, age, service)) return { to: 'stay' };

  const outgrown = ageProblem(current, age, null) !== null;
  const since = outgrown
    ? lastBirthday(person.dateOfBirth, day)
    : addMonths(person.workingSince, 6);
  const name = levelParts(current.label);
  const same = (level: Level) => {
    const parts = levelParts(level.label);
    return name.length > 0 && name.every((part) => parts.includes(part));
  };
  const juniors =
    age >= ADULT_AGE
      ? []
      : classificationsFor(
          levels.filter((level) => level.kind === 'junior' && same(level)),
          age,
          service,
        );
  const next = juniors.length
    ? juniors
    : levels.filter((level) => level.kind === 'adult' && same(level));
  if (next.length !== 1 || !next[0]) {
    return {
      to: 'ask',
      why: 'They have outgrown their junior rate, and more than one level could come next.',
      since,
    };
  }
  return { to: 'level', level: next[0], since };
}
