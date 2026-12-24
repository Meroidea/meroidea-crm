import { ageOn } from '@/lib/age';

import type { AwardEmployeeKind } from './award-rates';

/** Who a junior rate is for, read from the Commission's wording ("17 years", "Under 16 years"). */
export type JuniorBand = {
  /** The oldest age it covers; null when the wording gives none. */
  oldest: number | null;
  youngest: number | null;
  /** Some awards split an age at six months with the employer. */
  service: 'first_six_months' | 'after_six_months' | null;
};

export function juniorBand(label: string): JuniorBand {
  const under = /\bunder (\d+)/i.exec(label);
  const exact = /\b(\d+) years\b/i.exec(label);
  const andOver = /\b\d+ years (?:of age )?(?:and|or|&) over\b/i.test(label);
  const age = exact ? Number(exact[1]) : null;
  return {
    oldest: under ? Number(under[1]) - 1 : andOver ? null : age,
    youngest: under ? null : age,
    service: /more than 6 months/i.test(label)
      ? 'after_six_months'
      : /6 months or less/i.test(label)
        ? 'first_six_months'
        : null,
  };
}

/** Whole months between two calendar days. */
export function monthsBetween(from: string, to: string): number {
  const [fy = 0, fm = 0, fd = 0] = from.split('-').map(Number);
  const [ty = 0, tm = 0, td = 0] = to.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
}

/** Juniors are under 21; every award with a junior rate stops there or sooner. */
export const ADULT_AGE = 21;

/**
 * Whether a classification can lawfully be used for someone's age. A junior rate for an age they
 * have passed would underpay them, so it is refused; an adult rate for someone younger only pays
 * more, so it is allowed.
 */
export function ageProblem(
  option: { kind: AwardEmployeeKind; label: string },
  age: number | null,
  /** Months they have worked for the business, when that is known. */
  serviceMonths: number | null,
): string | null {
  if (option.kind !== 'junior') return null;
  if (age === null) return 'Enter their date of birth to use a junior rate';
  const band = juniorBand(option.label);
  if (age >= ADULT_AGE || (band.oldest !== null && age > band.oldest)) {
    return `They will be ${age} on that day, so this junior rate is too low for them`;
  }
  if (band.service === 'first_six_months' && serviceMonths !== null && serviceMonths >= 6) {
    return 'They have worked here for more than six months, so this junior rate is too low for them';
  }
  return null;
}

/** The classifications worth showing for someone: their own junior band, and everything not junior. */
export function classificationsFor<T extends { kind: AwardEmployeeKind; label: string }>(
  options: T[],
  age: number | null,
  serviceMonths: number | null,
): T[] {
  if (age === null) return options;
  return options.filter((option) => {
    if (option.kind !== 'junior') return true;
    if (ageProblem(option, age, serviceMonths)) return false;
    const band = juniorBand(option.label);
    if (band.youngest !== null && age < band.youngest) return false;
    return !(band.service === 'after_six_months' && serviceMonths !== null && serviceMonths < 6);
  });
}

/** What will move a junior's minimum while nothing about the job changes. */
export function juniorWarning(kind: AwardEmployeeKind, label: string): string | null {
  if (kind !== 'junior') return null;
  const band = juniorBand(label);
  return `This is a junior rate. Their minimum goes up on each birthday until the adult rate applies${
    band.service === 'first_six_months' ? ', and again after six months with you' : ''
  }. Change their pay conditions from that day.`;
}

export const ageAt = (dateOfBirth: string | null | undefined, day: string | null | undefined) =>
  dateOfBirth && day && /^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? ageOn(dateOfBirth, day)
    : null;

/** The least an annual salary can be for these weekly hours, in whole cents rounded up. */
export function minimumSalary(minimumHourly: string, hoursPerWeek: string | null): string | null {
  const hours = Number(hoursPerWeek || '38');
  const cents = Math.round(Number(minimumHourly) * 100);
  if (!(hours > 0) || !(cents > 0)) return null;
  return (Math.ceil(Math.round(cents * hours * 100 * 52) / 100) / 100).toFixed(2);
}
