import { MA000002 } from './ma000002';
import { MA000003 } from './ma000003';
import { MA000004 } from './ma000004';
import { MA000009 } from './ma000009';
import { MA000119 } from './ma000119';
import type { AwardInterpreter } from './types';

export type { AwardPay, AwardPayInput, AwardPayLine, AwardShift, AwardWarning } from './types';

/**
 * Awards whose rules have been written down from the award's text. For any other award the
 * Commission's rates are still shown, but which hours they apply to is left to the employer.
 */
const INTERPRETERS: Record<string, AwardInterpreter> = Object.fromEntries(
  [MA000002, MA000003, MA000004, MA000009, MA000119].map((award) => [award.code, award]),
);

export const awardInterpreter = (code: string | null | undefined): AwardInterpreter | null =>
  (code && INTERPRETERS[code]) || null;
