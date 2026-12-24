import { addDaysToDate, daysBetweenDates } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';

import { EMPLOYMENT_TYPE_LABELS, type EmploymentType, type Statement } from './compliance';
import { emptyDetails, type ContractDetails, type ContractShape } from './contract-fields';
import { plainLines, plainText } from './contract-format';
import {
  assemble,
  detailReader,
  employerParty,
  salarySection,
  statementSection,
  type Section,
} from './templates';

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
  employerLegalName?: string | null;
  employeeName: string;
  startDate: string;
  before: PayTerms;
  after: PayTerms;
  reason: string | null;
  statements: Statement[];
  details?: ContractDetails | null;
}): string {
  const { after } = input;
  const contractor = after.employmentType === 'contractor';
  const shape: ContractShape = {
    employmentType: after.employmentType,
    payBasis: after.payBasis,
    awardCode: after.awardCode,
    change: true,
  };
  const details = input.details ?? emptyDetails(shape);
  const read = detailReader(shape, details);
  const from = formatCalendarDate(input.startDate);
  const party = employerParty(input);
  const pattern = read.many('workPattern');
  const fixedFor = read.many('fixedTermReason');
  const table = (rows: [string, string][]) =>
    rows.map(([label, value]) => `| ${label} | ${plainText(value)}`).join('\n');

  const sections: Section[] = [
    {
      heading: 'What changes',
      blocks: [
        table(
          termChanges(input.before, after).map(({ label, from: was, to }) => [
            label,
            `${was} → ${to}`,
          ]),
        ),
      ],
    },
    {
      heading: `Your conditions from ${from}`,
      blocks: [
        table(
          described(after).filter(
            ([label]) => !(contractor && (label === 'Award' || label === 'Classification')),
          ),
        ),
        ...(pattern.length > 0
          ? [
              after.employmentType === 'part_time'
                ? 'These are your agreed days, start and finish times and meal breaks. They change only if we both agree in writing, or in another way an award that covers you allows:'
                : 'You normally work:',
              pattern.map((line) => `- ${line}`).join('\n'),
            ]
          : []),
        ...(fixedFor.length > 0 ? [`It is for a fixed term because: ${fixedFor.join(' ')}`] : []),
        ...(after.employmentType === 'casual' && input.before.employmentType !== 'casual'
          ? [
              'As a casual you have no firm advance commitment to continuing and indefinite work. Your rate includes the casual loading, paid instead of entitlements such as paid annual leave and paid personal leave. Leave you have already built up is dealt with as the law requires.',
            ]
          : []),
      ],
    },
    ...(after.payBasis === 'annual' && after.awardCode && !contractor ? [salarySection(read)] : []),
    ...details.extra.flatMap((term) => {
      const lines = plainLines(term.text);
      return lines.length > 0
        ? [{ heading: plainText(term.heading) || 'Additional term', blocks: lines }]
        : [];
    }),
    {
      heading: 'Everything else',
      blocks: [
        'All other terms of your contract stay the same. Your service continues without a break.',
        ...(contractor
          ? []
          : [
              'Nothing in this change gives you less than the National Employment Standards or any award that covers you.',
            ]),
        'This change applies only once both of us have signed it.',
      ],
    },
    ...statementSection(input.statements, 'change'),
  ];
  return assemble(
    'Change to your pay conditions',
    [
      `Between ${party} (“we”, “us”) and ${plainText(input.employeeName)} (“you”).`,
      `From ${from} your pay conditions change as set out below. Until then, your current conditions stay as they are.`,
      ...(input.reason ? [`Reason: ${plainText(input.reason)}`] : []),
    ],
    sections,
  );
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
