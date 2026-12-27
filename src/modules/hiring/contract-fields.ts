import type { EmploymentType } from './compliance';

/**
 * What a business fills in and chooses before a contract can be sent (ADR-138). The terms the
 * system already holds (names, pay, award, dates) are not here: they are never retyped, so the
 * contract can't disagree with what payroll uses.
 */

export const FIELD_KEYS = [
  'workLocation',
  'reportsTo',
  'duties',
  'workPattern',
  'payCycle',
  'superFund',
  'fixedTermReason',
  'salaryCovers',
  'salaryMethod',
  'salaryHours',
  'surveillance',
  'services',
  'paymentTerms',
  'gst',
  'insurance',
  'contractorNotice',
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

export const CLAUSE_KEYS = [
  'policies',
  'confidentiality',
  'property',
  'timekeeping',
  'ip',
  'socialMedia',
  'surveillance',
] as const;
export type ClauseKey = (typeof CLAUSE_KEYS)[number];

export type ExtraTerm = { heading: string; text: string };

export type ContractDetails = {
  fields: Partial<Record<FieldKey, string>>;
  clauses: ClauseKey[];
  extra: ExtraTerm[];
};

export const FIELD_MAX = 1500;
export const EXTRA_MAX = 10;

/** The facts that decide which details a contract needs. */
export type ContractShape = {
  employmentType: EmploymentType;
  payBasis: 'hourly' | 'annual';
  awardCode: string | null;
  /** A change to pay conditions states only what the change touches. */
  change: boolean;
};

export type FieldDef = {
  key: FieldKey;
  label: string;
  hint: string;
  /** What stands in the contract until it is filled in. */
  placeholder: string;
  required: boolean;
  multiline?: boolean;
  options?: readonly string[];
};

export const PAY_CYCLES = ['Weekly', 'Fortnightly', 'Monthly'] as const;
export const GST_OPTIONS = [
  'GST is added to the fee. The contractor is registered for GST.',
  'No GST is charged. The contractor is not registered for GST.',
] as const;

const ALL: Record<FieldKey, Omit<FieldDef, 'key' | 'required'>> = {
  workLocation: {
    label: 'Work location',
    hint: 'The address or site where they mainly work',
    placeholder: 'work location',
  },
  reportsTo: {
    label: 'Reports to',
    hint: 'A position or a name. Left blank, it says “the manager we name to you”',
    placeholder: 'manager',
  },
  duties: {
    label: 'Main duties',
    hint: 'One duty on each line',
    placeholder: 'main duties',
    multiline: true,
  },
  workPattern: {
    label: 'Agreed days and times',
    hint: 'One day on each line, with start and finish times and the meal break, such as “Monday 9:00 am to 2:30 pm, 30 minute unpaid meal break”',
    placeholder: 'days worked, start and finish times and meal breaks',
    multiline: true,
  },
  payCycle: {
    label: 'Paid every',
    hint: 'Wages must be paid at least monthly, and more often under many awards',
    placeholder: 'pay cycle',
    options: PAY_CYCLES,
  },
  superFund: {
    label: 'Default super fund',
    hint: 'Used when they choose no fund and have no stapled one. Leave blank if you have none',
    placeholder: 'default super fund',
  },
  fixedTermReason: {
    label: 'Why the job ends on a set date',
    hint: 'Such as covering parental leave, or a project with a known finish',
    placeholder: 'reason for the fixed term',
    multiline: true,
  },
  salaryCovers: {
    label: 'Award payments the salary covers',
    hint: 'Name each one, such as minimum weekly rates, allowances, overtime and penalty rates',
    placeholder: 'award payments the salary covers',
    multiline: true,
  },
  salaryMethod: {
    label: 'How the salary was worked out',
    hint: 'Show the assumptions, such as the ordinary, overtime and penalty hours expected each week',
    placeholder: 'how the salary was worked out',
    multiline: true,
  },
  salaryHours: {
    label: 'Most hours the salary covers',
    hint: 'The most overtime and penalty hours in a pay period before extra is paid on top',
    placeholder: 'most overtime and penalty hours covered in a pay period',
  },
  surveillance: {
    label: 'What is monitored, how and when',
    hint: 'Say the kind (camera, computer or tracking), how it is done, when it starts, and whether it is continuous and ongoing',
    placeholder: 'kind of monitoring, how it is done and when it starts',
    multiline: true,
  },
  services: {
    label: 'Services and what is delivered',
    hint: 'One item on each line. Describe results, not hours of attendance',
    placeholder: 'services to be provided',
    multiline: true,
  },
  paymentTerms: {
    label: 'When invoices are paid',
    hint: 'Such as “Within 14 days of receiving a valid invoice”',
    placeholder: 'when invoices are paid',
  },
  gst: {
    label: 'GST',
    hint: 'Check their registration on the Australian Business Register',
    placeholder: 'GST treatment',
    options: GST_OPTIONS,
  },
  insurance: {
    label: 'Insurance they must hold',
    hint: 'Such as “Public liability of at least $10 million”, or “None required”',
    placeholder: 'insurance the contractor must hold',
  },
  contractorNotice: {
    label: 'Notice to end early',
    hint: 'Such as “14 days in writing”',
    placeholder: 'notice to end early',
  },
};

/** The details this contract asks for, in the order they appear in it. */
export function fieldsFor(shape: ContractShape, clauses: readonly ClauseKey[]): FieldDef[] {
  const field = (key: FieldKey, required: boolean): FieldDef => ({ key, required, ...ALL[key] });
  const type = shape.employmentType;
  if (type === 'contractor') {
    if (shape.change) return [];
    return [
      field('services', true),
      field('workLocation', false),
      field('paymentTerms', true),
      field('gst', true),
      field('insurance', true),
      field('contractorNotice', true),
    ];
  }
  const salaried = shape.payBasis === 'annual' && Boolean(shape.awardCode);
  const terms = [
    ...(type === 'part_time'
      ? [field('workPattern', true)]
      : type === 'casual'
        ? []
        : [field('workPattern', false)]),
    ...(type === 'fixed_term' ? [field('fixedTermReason', true)] : []),
    ...(salaried
      ? [field('salaryCovers', true), field('salaryMethod', true), field('salaryHours', true)]
      : []),
  ];
  if (shape.change) return terms;
  return [
    field('workLocation', true),
    field('reportsTo', false),
    field('duties', true),
    ...terms,
    field('payCycle', true),
    field('superFund', false),
    ...(clauses.includes('surveillance') ? [field('surveillance', true)] : []),
  ];
}

export type ClauseDef = { key: ClauseKey; label: string; hint: string; standard: boolean };

/** Clauses a business can leave out or add. Everything the law requires is always in. */
export function clausesFor(shape: ContractShape): ClauseDef[] {
  if (shape.change) return [];
  const all: (ClauseDef & { contractor: boolean })[] = [
    {
      key: 'policies',
      label: 'Workplace policies',
      hint: 'Follow your policies, which are not part of the contract',
      standard: true,
      contractor: false,
    },
    {
      key: 'timekeeping',
      label: 'Recording hours',
      hint: 'Clock in and out personally, for every shift',
      standard: shape.payBasis === 'hourly',
      contractor: false,
    },
    {
      key: 'confidentiality',
      label: 'Confidential information',
      hint: 'Protects your business information, during and after',
      standard: true,
      contractor: true,
    },
    {
      key: 'property',
      label: 'Returning property',
      hint: 'Keys, uniforms, devices and records come back at the end',
      standard: true,
      contractor: true,
    },
    {
      key: 'ip',
      label: 'Ownership of work',
      hint: 'You own what they create for you',
      standard: shape.employmentType === 'contractor',
      contractor: true,
    },
    {
      key: 'socialMedia',
      label: 'Photos and social media',
      hint: 'No photos of customers or colleagues, or speaking for the business, without permission',
      standard: false,
      contractor: false,
    },
    {
      key: 'surveillance',
      label: 'Cameras and monitoring',
      hint: 'Written notice of cameras, computer monitoring or tracking',
      standard: false,
      contractor: false,
    },
  ];
  return all
    .filter((clause) => shape.employmentType !== 'contractor' || clause.contractor)
    .map(({ key, label, hint, standard }) => ({ key, label, hint, standard }));
}

export const emptyDetails = (shape: ContractShape): ContractDetails => ({
  fields: {},
  clauses: clausesFor(shape)
    .filter((clause) => clause.standard)
    .map((clause) => clause.key),
  extra: [],
});

/** The required details still blank. A contract with any can't be sent. */
export function missingDetails(shape: ContractShape, details: ContractDetails): FieldDef[] {
  return fieldsFor(shape, details.clauses).filter(
    (field) => field.required && !details.fields[field.key]?.trim(),
  );
}

/** What a new hire for the same position can start from. Everything else is one person's own. */
const SAME_POSITION: readonly FieldKey[] = [
  'workLocation',
  'reportsTo',
  'duties',
  'payCycle',
  'superFund',
  'surveillance',
  'services',
  'paymentTerms',
  'contractorNotice',
];
/** What is true of the business whatever the position. */
const WHOLE_BUSINESS: readonly FieldKey[] = [
  'workLocation',
  'payCycle',
  'superFund',
  'surveillance',
  'paymentTerms',
];

/**
 * Details to start a contract with, taken from the business's own earlier ones. Terms it wrote
 * itself are not carried over: they may have been agreed with, or be about, one person.
 */
export function startingDetails(
  shape: ContractShape,
  earlier: { samePosition: ContractDetails | null; latest: ContractDetails | null },
  known: ContractDetails['fields'] = {},
): ContractDetails {
  const start = emptyDetails(shape);
  if (shape.change) return start;
  const allowed = new Set(clausesFor(shape).map((clause) => clause.key));
  const previous = earlier.samePosition ?? earlier.latest;
  const clauses = previous ? previous.clauses.filter((key) => allowed.has(key)) : start.clauses;
  const wanted = new Set(fieldsFor(shape, clauses).map((field) => field.key));
  const taken = (from: ContractDetails | null, keys: readonly FieldKey[]) =>
    Object.fromEntries(
      keys.flatMap((key) =>
        from?.fields[key] && wanted.has(key) ? [[key, from.fields[key]]] : [],
      ),
    );
  return {
    fields: {
      ...known,
      ...taken(earlier.latest, WHOLE_BUSINESS),
      ...taken(earlier.samePosition, SAME_POSITION),
    },
    clauses,
    extra: [],
  };
}

const RISKS: [RegExp, string][] = [
  [
    /non-?compet|compete (?:with|against)|restraint|poach|solicit/i,
    'Limits on where someone works next are only enforceable if they are no wider than needed, and the Australian Government plans to ban them for most employees. Get legal advice first.',
  ],
  [
    /(?:not|never|must not|mustn.t|may not).{0,60}(?:pay|salary|wage|rate|conditions).{0,60}(?:colleague|anyone|other|discuss|disclos|share|confiden)|(?:discuss|disclos|share).{0,40}(?:pay|salary|wage)|(?:pay|salary|wage)s?.{0,30}(?:is|are|be|kept|keep) (?:confidential|secret)/i,
    'You can’t stop someone from sharing their pay or conditions. A term that tries has no effect, and offering it can be penalised.',
  ],
  [
    /deduct|withhold|bond|repay|reimburse/i,
    'Money can only come out of wages with written consent for that amount and for their benefit, or as an award or the law allows. For someone under 18 a parent or guardian must agree too.',
  ],
  [
    /super(?:annuation)?.{0,40}(?:includ|not (?:be )?pa|waive|no )|(?:waive|no|without|instead of).{0,20}super/i,
    'Super can’t be signed away. It is owed on top of ordinary pay whatever the contract says.',
  ],
  [
    /(?:waive|give up|forgo|not (?:be )?entitled|no entitlement|in full satisfaction).{0,80}(?:leave|overtime|penalt|break|holiday|award|notice|redundan)/i,
    'Award and National Employment Standards entitlements can’t be signed away. A term that tries has no effect.',
  ],
  [
    /unpaid (?:trial|training|work|meeting)|trial shift|work for free/i,
    'Time spent working, training or in required meetings is paid. Only a short demonstration of skill can be unpaid.',
  ],
  [
    /(?:always|must|required to).{0,30}(?:available|on call|answer|respond)|24\/7/i,
    'Employees have a right to disconnect outside their hours unless refusing contact would be unreasonable.',
  ],
];

/** Points to check in terms the business wrote itself. A prompt to check, never legal advice. */
export function termRisks(text: string): string[] {
  return RISKS.flatMap(([pattern, message]) => (pattern.test(text) ? [message] : []));
}
