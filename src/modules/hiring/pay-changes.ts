import { addDaysToDate, daysBetweenDates } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';

import { EMPLOYMENT_TYPE_LABELS, type EmploymentType, type Statement } from './compliance';

/*
 * Changes to pay conditions (ADR-135). Each is its own agreement that takes over on its start date,
 * so which conditions apply is always a question about a day, never about "the latest row".
 */

type Dated = { status: string; startDate: string; acceptedAt: Date | null };

/**
 * The agreement in force on a day: the accepted one that started most recently. Two that start on
 * the same day are settled by which was accepted last. Before the first one starts, it is the first.
 */
export function agreementOn<T extends Dated>(agreements: T[], day: string): T | null {
  const newestFirst = agreements
    .filter((row) => row.status === 'accepted')
    .sort(
      (a, b) =>
        b.startDate.localeCompare(a.startDate) ||
        (b.acceptedAt?.getTime() ?? 0) - (a.acceptedAt?.getTime() ?? 0),
    );
  const started = newestFirst.find((row) => row.startDate <= day);
  if (started) return started;
  const first = newestFirst.at(-1);
  return first ? (newestFirst.find((row) => row.startDate === first.startDate) ?? first) : null;
}

/** What to show as someone's contract: the one in force, or the newest while none is accepted. */
export function currentAgreement<T extends Dated & { createdAt: Date }>(
  agreements: T[],
  day: string,
): T | null {
  return (
    agreementOn(agreements, day) ??
    [...agreements].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ??
    null
  );
}

export type PayTerms = {
  employmentType: EmploymentType;
  positionTitle: string;
  endDate: string | null;
  hoursPerWeek: string | null;
  payBasis: 'hourly' | 'annual';
  payRate: string;
  currency: string;
  awardCode: string | null;
  awardName: string | null;
  classification: string | null;
};

const money = (amount: string, currency: string) =>
  new Intl.NumberFormat('en-AU', { style: 'currency', currency }).format(Number(amount));

/** The conditions as someone reads them, in the order they are shown. */
function described(terms: PayTerms): [string, string][] {
  return [
    ['Employment type', EMPLOYMENT_TYPE_LABELS[terms.employmentType]],
    ['Position', terms.positionTitle],
    [
      'Pay',
      `${money(terms.payRate, terms.currency)} ${terms.payBasis === 'hourly' ? 'an hour' : 'a year'}`,
    ],
    [
      'Hours',
      terms.hoursPerWeek
        ? `${Number(terms.hoursPerWeek)} a week`
        : terms.employmentType === 'casual'
          ? 'As offered'
          : 'Not set',
    ],
    [
      'Award',
      terms.awardName || terms.awardCode
        ? [terms.awardName, terms.awardCode && `(${terms.awardCode})`].filter(Boolean).join(' ')
        : 'None recorded',
    ],
    ['Classification', terms.classification ?? 'None recorded'],
    ['End date', terms.endDate ? formatCalendarDate(terms.endDate) : 'None'],
  ];
}

export type TermChange = { label: string; from: string; to: string };

/** Only what differs between two sets of conditions. */
export function termChanges(before: PayTerms, after: PayTerms): TermChange[] {
  const next = described(after);
  return described(before).flatMap(([label, from], index) => {
    const to = next[index]?.[1] ?? '';
    return from === to ? [] : [{ label, from, to }];
  });
}

/** The wording both sides sign for a change: what moves, from when, and that the rest stands. */
export function changeWording(input: {
  employerName: string;
  employeeName: string;
  startDate: string;
  before: PayTerms;
  after: PayTerms;
  reason: string | null;
  statements: Statement[];
}): string {
  const { after } = input;
  const contractor = after.employmentType === 'contractor';
  const sections: [string, string[]][] = [
    [
      'Change to your pay conditions',
      [
        `Between ${input.employerName} ("we", "us") and ${input.employeeName} ("you").`,
        `From ${formatCalendarDate(input.startDate)} your pay conditions change as set out below. Until then, your current conditions stay as they are.`,
        ...(input.reason ? [`Reason: ${input.reason}`] : []),
      ],
    ],
    [
      'What changes',
      termChanges(input.before, after).map(({ label, from, to }) => `${label}: ${from} → ${to}`),
    ],
    [
      `Your conditions from ${formatCalendarDate(input.startDate)}`,
      described(after)
        .filter(([label]) => !(contractor && (label === 'Award' || label === 'Classification')))
        .map(([label, value]) => `${label}: ${value}`),
    ],
    [
      'Everything else',
      [
        'All other terms of your contract stay the same. Your service continues without a break.',
        ...(contractor
          ? []
          : [
              'Nothing in this change gives you less than the National Employment Standards or any award that covers you.',
            ]),
        'This change applies only once both of us have signed it.',
      ],
    ],
  ];
  if (input.statements.length > 0) {
    sections.push([
      'Statements given to you with this change',
      input.statements.map((statement) => `${statement.title}: ${statement.url}`),
    ]);
  }
  sections.push([
    'About this wording',
    [
      'STARTER TEMPLATE. This wording was generated from a general template and has not been reviewed for your circumstances. The employer is responsible for having it checked before relying on it.',
    ],
  ]);
  return sections
    .map(([heading, paragraphs]) => [`## ${heading}`, ...paragraphs].join('\n\n'))
    .join('\n\n');
}

type Joined = {
  id: string;
  contractStatus: string | null;
  contractCreatedAt: Date | null;
  startDate: string | null;
  acceptedAt: Date | null;
};

/** One row for each person from people joined to all their contracts, keeping the current one. */
export function onePerPerson<T extends Joined>(rows: T[], day: string): T[] {
  const people = new Map<string, T[]>();
  for (const row of rows) people.set(row.id, [...(people.get(row.id) ?? []), row]);
  return [...people.values()].flatMap((own) => {
    const agreements = own.flatMap((row) =>
      row.contractStatus && row.startDate && row.contractCreatedAt
        ? [
            {
              row,
              status: row.contractStatus,
              startDate: row.startDate,
              acceptedAt: row.acceptedAt,
              createdAt: row.contractCreatedAt,
            },
          ]
        : [],
    );
    return currentAgreement(agreements, day)?.row ?? own[0] ?? [];
  });
}

/** The next pay cycles that start on or after `earliest`, following on from a known one. */
export function upcomingCycles(
  known: { from: string; days: number },
  earliest: string,
  count = 6,
): { from: string; to: string }[] {
  const ahead = Math.max(0, Math.ceil(daysBetweenDates(known.from, earliest) / known.days));
  return Array.from({ length: count }, (_, index) => {
    const from = addDaysToDate(known.from, (ahead + index) * known.days);
    return { from, to: addDaysToDate(from, known.days - 1) };
  });
}
