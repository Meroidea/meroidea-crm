/**
 * Workers' compensation wage declarations (ADR-105). Pure: tested on its own
 * (tests/unit/workers-comp.test.ts). Amounts are integer cents.
 *
 * Each state's scheme asks for the wages paid in the policy period, by its own definition. Pay is
 * broken into the parts the definitions differ on; each scheme's definition, kept here with its
 * source, says which parts count. Where a definition could not be confirmed, every part is shown
 * and the business ticks what its insurer's definition includes; nothing is assumed.
 */
import type { PayslipLine } from './lines';

export const WAGE_PARTS = {
  ordinary: 'Ordinary pay, penalty rates and loadings',
  overtime: 'Overtime',
  allowances: 'Allowances',
  bonuses: 'Bonuses and commissions',
  directorsFees: 'Directors’ fees',
  leaveTaken: 'Paid leave taken (annual, personal, long service)',
  leavePaidOut: 'Leave cashed out or paid out on termination',
  parentalLeave: 'Paid parental leave paid by the employer',
  workersComp: 'Workers’ compensation paid through payroll',
  superGuarantee: 'Employer super (Super Guarantee)',
} as const;
export type WagePart = keyof typeof WAGE_PARTS;
export const WAGE_PART_KEYS = Object.keys(WAGE_PARTS) as WagePart[];

export type WageBreakdown = Record<WagePart, number>;

export const emptyBreakdown = (): WageBreakdown =>
  Object.fromEntries(WAGE_PART_KEYS.map((key) => [key, 0])) as WageBreakdown;

function toCents(amount: string): number {
  const negative = amount.trim().startsWith('-');
  const [whole = '0', fraction = ''] = amount.trim().replace('-', '').split('.');
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
}

/**
 * Adds one released payslip to a breakdown. Salary sacrificed amounts are inside the earnings they
 * came from (payslip lines are before salary sacrifice), so they are counted once, as wages.
 */
export function addPayslipWages(
  breakdown: WageBreakdown,
  payslip: { lines: PayslipLine[]; superAmount: string; gross: string },
): WageBreakdown {
  for (const line of payslip.lines) {
    const cents = toCents(line.amount);
    switch (line.kind) {
      case 'salary_sacrifice':
      case 'deduction':
        continue;
      case 'overtime':
        breakdown.overtime += cents;
        break;
      case 'allowance':
        breakdown.allowances += cents;
        break;
      case 'bonus':
        breakdown.bonuses += cents;
        break;
      case 'directors_fees':
        breakdown.directorsFees += cents;
        break;
      case 'leave':
        if (line.stpCode === 'C' || line.stpCode === 'U') breakdown.leavePaidOut += cents;
        else if (line.stpCode === 'P') breakdown.parentalLeave += cents;
        else if (line.stpCode === 'W') breakdown.workersComp += cents;
        else breakdown.leaveTaken += cents;
        break;
      default:
        breakdown.ordinary += cents;
    }
  }
  // A payslip made before pay lines were itemised: its whole gross is ordinary pay.
  if (payslip.lines.length === 0) breakdown.ordinary += toCents(payslip.gross);
  breakdown.superGuarantee += toCents(payslip.superAmount);
  return breakdown;
}

export function addBreakdowns(into: WageBreakdown, from: WageBreakdown): WageBreakdown {
  for (const key of WAGE_PART_KEYS) into[key] += from[key];
  return into;
}

/** The wages a definition counts. */
export function declaredCents(breakdown: WageBreakdown, included: Set<WagePart>): number {
  return WAGE_PART_KEYS.reduce((total, key) => total + (included.has(key) ? breakdown[key] : 0), 0);
}

/** A premium estimate at the insurer's rate (percent of wages, in basis points). */
export function premiumEstimateCents(wagesCents: number, rateBasisPoints: number): number {
  return Number((BigInt(wagesCents) * BigInt(rateBasisPoints) * 2n + 10_000n) / 20_000n);
}

export type SchemeDefinition = {
  state: 'NSW' | 'VIC' | 'QLD' | 'WA' | 'SA' | 'TAS' | 'ACT' | 'NT';
  scheme: string;
  /** Confirmed from the scheme's own pages; otherwise a starting point the business checks. */
  confirmed: boolean;
  included: WagePart[];
  /** Parts the definition is silent on in what could be read: never assumed, always flagged. */
  unconfirmed: WagePart[];
  /** Wages a person must add, because payroll does not hold them. */
  addByHand: string[];
  due: string;
  sources: string[];
};

const ALL_BUT = (...left: WagePart[]) => WAGE_PART_KEYS.filter((key) => !left.includes(key));

/**
 * NSW is confirmed from icare's wage definition ("What can wages include?"). The other schemes'
 * sites refused automated reading, so their starting point is every part paid to workers except
 * workers' compensation and parental leave, to be checked against the insurer's definition.
 */
export const SCHEMES: SchemeDefinition[] = [
  {
    state: 'NSW',
    scheme: 'icare (Workers Compensation Act 1987)',
    confirmed: true,
    included: ALL_BUT('workersComp', 'parentalLeave'),
    unconfirmed: ['parentalLeave'],
    addByHand: [
      'Grossed-up value of fringe benefits',
      'Contractors deemed workers (labour, or the full contract value)',
      'Trust distributions to workers in place of wages',
    ],
    due: 'Actual wages within 4 months of the policy period ending; an estimate at each renewal.',
    sources: [
      'https://www.icare.nsw.gov.au/workers-compensation/employers/manage-your-policy/declaring-wages',
    ],
  },
  ...(['VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'] as const).map((state): SchemeDefinition => ({
    state,
    scheme: {
      VIC: 'WorkSafe Victoria',
      QLD: 'WorkCover Queensland',
      WA: 'WorkCover WA (approved insurers)',
      SA: 'ReturnToWorkSA',
      TAS: 'WorkSafe Tasmania (licensed insurers)',
      ACT: 'ACT private insurers',
      NT: 'NT WorkSafe (approved insurers)',
    }[state],
    confirmed: false,
    included: ALL_BUT('workersComp', 'parentalLeave'),
    unconfirmed: [...WAGE_PART_KEYS],
    addByHand: [
      'Fringe benefits, if the definition includes them',
      'Contractors deemed workers, if the definition includes them',
    ],
    due: 'See your policy or insurer for the declaration date.',
    sources: [],
  })),
];

export const schemeFor = (state: SchemeDefinition['state']) =>
  SCHEMES.find((scheme) => scheme.state === state)!;

/** The policy year that ends most recently on or before a day, for a policy starting in `month`. */
export function policyPeriods(
  month: number,
  today: string,
  count = 3,
): { start: string; end: string }[] {
  const year = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7));
  let startYear = thisMonth >= month ? year : year - 1;
  const periods: { start: string; end: string }[] = [];
  for (let index = 0; index < count; index += 1) {
    const mm = String(month).padStart(2, '0');
    const endMonth = month === 1 ? 12 : month - 1;
    const endYear = month === 1 ? startYear : startYear + 1;
    const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    periods.push({
      start: `${startYear}-${mm}-01`,
      end: `${endYear}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    });
    startYear -= 1;
  }
  return periods;
}
