import type { ResolvedPeriod } from '../periods';

/** What every generator is given: the period chosen, its options and the business's year. */
export type GeneratorInput = {
  period: ResolvedPeriod;
  options: { by?: 'due' | 'date'; basis?: 'accrual' | 'cash' };
  /** The month the business's financial year starts (7 for July unless the books say otherwise). */
  fyStartMonth: number;
};
