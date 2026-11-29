/**
 * Single Touch Payroll Phase 2 categories and the payslip arithmetic that depends on them
 * (ADR-097). Pure: tested on its own (tests/unit/stp.test.ts). Amounts are integer cents.
 *
 * Code lists are the ATO's STP Phase 2 reporting codes, as set out in the ATO's STP Phase 2
 * employer reporting guidelines and confirmed against several registered payroll products. Each
 * is kept here once, with the label people see. One is not yet confirmed from a primary source
 * and is marked so: see SUPER_LIABILITY_TYPES.
 */

export const INCOME_TYPES = {
  SAW: 'Salary and wages',
  CHP: 'Closely held payee',
  IAA: 'Inbound assignee to Australia',
  WHM: 'Working holiday maker',
  SWP: 'Seasonal worker programme',
  FEI: 'Foreign employment income',
  JPD: 'Joint petroleum development area',
  VOL: 'Voluntary agreement',
  LAB: 'Labour hire',
  OSP: 'Other specified payments',
} as const;
export type IncomeType = keyof typeof INCOME_TYPES;
/** Income types that need the country the work is done in, or the worker comes from. */
export const INCOME_TYPES_WITH_COUNTRY: readonly IncomeType[] = ['WHM', 'FEI', 'IAA'];

export const EMPLOYMENT_BASIS = {
  F: 'Full time',
  P: 'Part time',
  C: 'Casual',
  L: 'Labour hire',
  V: 'Voluntary agreement',
  D: 'Death beneficiary',
  N: 'Non-employee',
} as const;
export type EmploymentBasis = keyof typeof EMPLOYMENT_BASIS;

export const CESSATION_TYPES = {
  V: 'Voluntary cessation (resignation)',
  I: 'Ill health',
  D: 'Deceased',
  R: 'Redundancy',
  F: 'Dismissal',
  C: 'Contract cessation',
  T: 'Transfer',
} as const;
export type CessationType = keyof typeof CESSATION_TYPES;

/**
 * Paid leave (disaggregation of gross). Annual, personal and long service leave taken are O;
 * jury duty top-up and defence leave are A. Whether a leave payment is ordinary time earnings
 * (and so attracts super) is the default shown; the person can change it on the payslip.
 */
export const PAID_LEAVE_TYPES = {
  O: { label: 'Other paid leave (annual, personal, long service taken)', superable: true },
  P: { label: 'Paid parental leave', superable: false },
  W: { label: 'Workers’ compensation', superable: false },
  A: { label: 'Ancillary and defence leave', superable: false },
  C: { label: 'Cash out of leave in service', superable: false },
  U: { label: 'Unused leave on termination', superable: false },
} as const;
export type PaidLeaveType = keyof typeof PAID_LEAVE_TYPES;

export const ALLOWANCE_TYPES = {
  CD: { label: 'Cents per kilometre', superable: false },
  AD: { label: 'Award transport payments', superable: false },
  LD: { label: 'Laundry', superable: false },
  MD: { label: 'Overtime meal', superable: false },
  RD: { label: 'Domestic or overseas travel', superable: false },
  TD: { label: 'Tool', superable: false },
  KN: { label: 'Task', superable: true },
  QN: { label: 'Qualification and certification', superable: true },
  OD: { label: 'Other', superable: false },
} as const;
export type AllowanceType = keyof typeof ALLOWANCE_TYPES;

export const SALARY_SACRIFICE_TYPES = {
  S: 'Salary sacrificed to super',
  O: 'Salary sacrificed for other benefits',
} as const;
export type SalarySacrificeType = keyof typeof SALARY_SACRIFICE_TYPES;

export const DEDUCTION_TYPES = {
  F: 'Union or professional association fees',
  W: 'Workplace giving',
  G: 'Child support garnishee (s 72A notice)',
  D: 'Child support deduction (s 45 notice)',
} as const;
export type DeductionType = keyof typeof DEDUCTION_TYPES;

/**
 * L (Super Guarantee) and R (reasonable employer super contributions) are confirmed. An
 * ordinary time earnings code is reported by some products but is not confirmed from a primary
 * source here, so it is not used until checked against the ATO's specification.
 */
export const SUPER_LIABILITY_TYPES = {
  L: 'Super Guarantee',
  R: 'Reasonable employer super contributions',
} as const;

export const LEAVE_KINDS = {
  annual: 'Annual leave',
  personal: 'Personal (sick and carer’s) leave',
  long_service: 'Long service leave',
  other: 'Other leave',
} as const;
export type LeaveKind = keyof typeof LEAVE_KINDS;

/**
 * The ATO allowance category an award allowance most likely belongs to, from its name. A
 * starting point the person confirms on the payslip, never a final answer.
 */
export function suggestAllowanceType(title: string): AllowanceType {
  const name = title.toLowerCase();
  if (/laundry|washing/.test(name)) return 'LD';
  if (/\btools?\b|equipment/.test(name)) return 'TD';
  if (/meal/.test(name)) return 'MD';
  if (/per (km|kilomet)|kilomet|vehicle|\bcar\b|motor/.test(name)) return 'CD';
  if (/fares|transport/.test(name)) return 'AD';
  if (/travel/.test(name)) return 'RD';
  if (/first aid|qualif|certif|licen[cs]e|trade/.test(name)) return 'QN';
  if (
    /leading hand|supervis|in charge|cold|dirty|height|split shift|broken shift|task/.test(name)
  ) {
    return 'KN';
  }
  return 'OD';
}

/** What the person told their employer on their TFN declaration, as Meroidea keeps it. */
export type TaxDeclarationFacts = {
  hasTfn: boolean;
  taxResident: boolean | null;
  claimsTaxFreeThreshold: boolean | null;
  hasStudyLoan: boolean | null;
};

/**
 * The six-character tax treatment code for a regular employee: R, then T (tax-free threshold
 * claimed) or N, then S (study or training support loan) or X, then XXX (no Medicare levy or
 * offset variation). Anything else (foreign residents, no TFN, working holiday makers, seniors,
 * actors, voluntary agreements) needs the code chosen by a person, so null is returned.
 */
export function regularTaxTreatment(facts: TaxDeclarationFacts): string | null {
  if (!facts.hasTfn || facts.taxResident !== true || facts.claimsTaxFreeThreshold === null) {
    return null;
  }
  return `R${facts.claimsTaxFreeThreshold ? 'T' : 'N'}${facts.hasStudyLoan ? 'S' : 'X'}XXX`;
}

/** A tax treatment code's shape: category, option, loan, and three variation characters. */
export function isTaxTreatmentCode(code: string): boolean {
  return /^[RAHSWFNDV][A-Z][SX][A-Z0-9]{3}$/.test(code);
}

/** The basis STP reports for an employment type in a contract. */
export function employmentBasisFor(employmentType: string | null): EmploymentBasis | null {
  switch (employmentType) {
    case 'full_time':
      return 'F';
    case 'part_time':
      return 'P';
    case 'casual':
      return 'C';
    case 'contractor':
      return 'N';
    default:
      // A fixed-term contract is full or part time, which the contract's hours decide.
      return null;
  }
}

/** The ATO's check digit test for a tax file number (nine digits, or eight for older ones). */
export function isValidTfn(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{8,9}$/.test(digits)) return false;
  const weights = digits.length === 9 ? [1, 4, 3, 7, 5, 8, 6, 9, 10] : [10, 7, 8, 4, 6, 3, 5, 1];
  const sum = [...digits].reduce(
    (total, digit, index) => total + Number(digit) * weights[index]!,
    0,
  );
  return sum % 11 === 0;
}

/** The ABR's check for an Australian Business Number: 11 digits, weighted, modulus 89. */
export function isValidAbn(value: string): boolean {
  const digits = value.replace(/\s/g, '');
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = [...digits].reduce((total, digit, index) => {
    const value = index === 0 ? Number(digit) - 1 : Number(digit);
    return total + value * weights[index]!;
  }, 0);
  return sum % 89 === 0;
}

// ---------------------------------------------------------------------------------------------
// The payslip's totals from its lines

/** How a payslip line counts. Earnings are paid; salary sacrifice and deductions are taken off. */
export type LineRole = 'earning' | 'salary_sacrifice' | 'deduction';

export type TotalsLine = {
  role: LineRole;
  /** Cents. Always positive; the role says which way it goes. */
  cents: number;
  superable: boolean;
  /** For salary sacrifice, S (to super) or O (other benefits). */
  code?: string | null;
};

export type PayslipTotals = {
  /** Every earning before anything is taken off. */
  grossCents: number;
  sacrificeSuperCents: number;
  sacrificeOtherCents: number;
  /** What tax is worked out on: gross less salary sacrifice. */
  taxableCents: number;
  postTaxCents: number;
  /** Earnings that are ordinary time (or qualifying) earnings. */
  superableCents: number;
};

export function payslipTotals(lines: TotalsLine[]): PayslipTotals {
  let gross = 0;
  let sacrificeSuper = 0;
  let sacrificeOther = 0;
  let post = 0;
  let superable = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.cents) || line.cents < 0)
      throw new Error('Amounts are positive cents');
    if (line.role === 'earning') {
      gross += line.cents;
      if (line.superable) superable += line.cents;
    } else if (line.role === 'salary_sacrifice') {
      if (line.code === 'S') sacrificeSuper += line.cents;
      else sacrificeOther += line.cents;
    } else {
      post += line.cents;
    }
  }
  return {
    grossCents: gross,
    sacrificeSuperCents: sacrificeSuper,
    sacrificeOtherCents: sacrificeOther,
    taxableCents: gross - sacrificeSuper - sacrificeOther,
    postTaxCents: post,
    superableCents: superable,
  };
}

/** Super Guarantee on the superable earnings at a rate such as "12", rounded half up to the cent. */
export function superGuaranteeCents(superableCents: number, rate: string): number {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(rate.trim());
  if (!match) throw new Error('A rate like 12 or 11.5');
  const points = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  // superable × points / 10,000, half up, in integers.
  return Math.floor((superableCents * points * 2 + 10_000) / 20_000);
}

// ---------------------------------------------------------------------------------------------
// Is this person ready to be reported?

export type StpPayeeFacts = {
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  addressLine1: string | null;
  addressSuburb: string | null;
  addressState: string | null;
  addressPostcode: string | null;
  addressCountry: string;
  employmentBasis: string | null;
  incomeType: string;
  incomeCountry: string | null;
  taxTreatmentCode: string | null;
  /** From the person's accepted contract. */
  contractEmploymentType: string | null;
  commencementDate: string | null;
  endedOn: string | null;
  cessationType: string | null;
  /** Null when the person looking may not see tax details. */
  declaration: TaxDeclarationFacts | null;
};

export type StpPayeeStatus = {
  basis: EmploymentBasis | null;
  taxTreatment: string | null;
  /** What is missing or needs a person's choice, in plain words. */
  missing: string[];
};

/** What STP will report for a person, and what still needs filling in before it can. */
export function stpPayeeStatus(facts: StpPayeeFacts): StpPayeeStatus {
  const missing: string[] = [];
  const basis =
    (facts.employmentBasis as EmploymentBasis | null) ??
    employmentBasisFor(facts.contractEmploymentType);
  if (!basis) missing.push('Employment basis (full time or part time for a fixed-term contract)');
  if (!facts.dateOfBirth) missing.push('Date of birth');
  if (!facts.addressLine1 || !facts.addressSuburb) missing.push('Address');
  if (facts.addressCountry === 'AU' && (!facts.addressState || !facts.addressPostcode)) {
    missing.push('State and postcode');
  }
  if (INCOME_TYPES_WITH_COUNTRY.includes(facts.incomeType as IncomeType) && !facts.incomeCountry) {
    missing.push('Country for the income type');
  }
  if (!facts.commencementDate) missing.push('Start date (an accepted contract)');
  if (facts.endedOn && !facts.cessationType) missing.push('Why employment ended');
  let taxTreatment = facts.taxTreatmentCode;
  if (!taxTreatment && facts.declaration) {
    taxTreatment = regularTaxTreatment(facts.declaration);
    if (!facts.declaration.hasTfn) missing.push('Tax file number declaration');
    else if (!taxTreatment) missing.push('Tax treatment code (choose one: not a regular resident)');
  }
  return { basis, taxTreatment, missing };
}
