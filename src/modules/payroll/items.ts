import 'server-only';

import { and, eq, sql } from 'drizzle-orm';

import { employeePayrollDetails, payslips } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { lineRole, type PayslipLine } from './lines';
import { withholdingFor } from './payg';
import type { PayItemInput, UpdatePayItemsInput } from './schemas';
import {
  ALLOWANCE_TYPES,
  PAID_LEAVE_TYPES,
  payslipTotals,
  suggestAllowanceType,
  superGuaranteeCents,
} from './stp';

/**
 * Pay items on a draft payslip (ADR-097): leave taken or paid out, bonuses and commissions,
 * directors' fees, allowances, salary sacrifice and deductions, each with its STP Phase 2 code.
 * The lines worked out from hours stay as they are, apart from the ATO category of an allowance.
 * Every total is worked out again: gross, what comes off before tax, super on the superable
 * earnings, tax (unless typed by hand) and net.
 */

const toCents = (amount: string): number => {
  const [whole = '0', fraction = ''] = amount.trim().split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
};
const toAmount = (cents: number) =>
  `${Math.trunc(cents / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;

/** Hours × rate, half up to the cent, in integers (hours to two places, rate in cents). */
function leaveCents(hours: string, rate: string): number {
  const [whole = '0', fraction = ''] = hours.trim().split('.');
  const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
  return Math.floor((hundredths * toCents(rate) * 2 + 100) / 200);
}

function lineFor(item: PayItemInput): PayslipLine {
  const base = { units: null, multiplier: null, clause: null, manual: true };
  switch (item.kind) {
    case 'leave': {
      const cents = leaveCents(item.hours, item.rate);
      return {
        ...base,
        title: item.title,
        kind: 'leave',
        minutes: Math.round(Number(item.hours) * 60),
        rate: item.rate,
        amount: toAmount(cents),
        superable: item.superable ?? PAID_LEAVE_TYPES[item.stpCode].superable,
        stpCode: item.stpCode,
        leaveKind: item.leaveKind,
      };
    }
    case 'allowance':
      return {
        ...base,
        title: item.title,
        kind: 'allowance',
        minutes: null,
        units: 1,
        rate: item.amount,
        amount: item.amount,
        superable: item.superable ?? ALLOWANCE_TYPES[item.stpCode].superable,
        stpCode: item.stpCode,
      };
    case 'salary_sacrifice':
    case 'deduction':
      return {
        ...base,
        title: item.title,
        kind: item.kind,
        minutes: null,
        rate: item.amount,
        amount: item.amount,
        superable: false,
        stpCode: item.stpCode,
      };
    default:
      // Bonuses, commissions and directors' fees are ordinary time earnings unless they are for
      // overtime only; the person can say otherwise.
      return {
        ...base,
        title: item.title,
        kind: item.kind,
        minutes: null,
        rate: item.amount,
        amount: item.amount,
        superable: item.superable ?? true,
        stpCode: null,
      };
  }
}

export async function updatePayItems(
  ctx: TenantContext,
  input: UpdatePayItemsInput,
): Promise<{ id: string; taxRecalculated: boolean; taxReason: string | null }> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, async (tx) => {
    const [payslip] = await tx
      .select()
      .from(payslips)
      .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.id, input.id)))
      .limit(1)
      .for('update');
    if (!payslip) throw new AppError('NOT_FOUND', 'That payslip was not found.');
    if (payslip.status !== 'draft') {
      throw new AppError('CONFLICT', 'A released payslip cannot be changed.');
    }

    // The lines worked out from hours, with any allowance category corrected.
    const worked = payslip.lines
      .filter((line) => !line.manual)
      .map((line, index) =>
        line.kind === 'allowance'
          ? {
              ...line,
              stpCode:
                input.allowanceCodes[String(index)] ??
                line.stpCode ??
                suggestAllowanceType(line.title),
            }
          : line,
      );
    const lines = [...worked, ...input.items.map(lineFor)];
    const totals = payslipTotals(
      lines.map((line) => ({
        role: lineRole(line.kind),
        cents: toCents(line.amount),
        superable: line.superable,
        code: line.stpCode ?? null,
      })),
    );
    if (totals.taxableCents < 0) {
      throw new AppError('VALIDATION', 'Salary sacrifice cannot be more than gross pay.');
    }

    let taxCents = toCents(payslip.taxWithheld);
    let taxRecalculated = false;
    let taxReason: string | null = null;
    if (!payslip.taxManual) {
      const canReadDetails = hasPermission(ctx, 'employees.view_sensitive');
      const [declaration] = canReadDetails
        ? await tx
            .select({
              hasTaxFileNumber: sql<boolean>`${employeePayrollDetails.taxFileNumberCiphertext} is not null`,
              taxResident: employeePayrollDetails.taxResident,
              claimsTaxFreeThreshold: employeePayrollDetails.claimsTaxFreeThreshold,
              hasStudyLoan: employeePayrollDetails.hasStudyLoan,
            })
            .from(employeePayrollDetails)
            .where(
              and(
                eq(employeePayrollDetails.tenantId, ctx.tenantId),
                eq(employeePayrollDetails.employeeId, payslip.employeeId),
              ),
            )
            .limit(1)
        : [];
      const days =
        Math.round(
          (Date.parse(`${payslip.periodEnd}T00:00:00Z`) -
            Date.parse(`${payslip.periodStart}T00:00:00Z`)) /
            86_400_000,
        ) + 1;
      const withholding = canReadDetails
        ? withholdingFor({
            grossCents: totals.taxableCents,
            weeks: Math.max(1, Math.round(days / 7)),
            paymentDate: payslip.paymentDate,
            employmentType: payslip.employmentType ?? '',
            declaration: declaration ?? null,
          })
        : ({
            calculated: false,
            reason: 'Tax needs permission to see staff tax details.',
          } as const);
      if (withholding.calculated) {
        taxCents = withholding.cents;
        taxRecalculated = true;
      } else {
        taxReason = withholding.reason;
      }
    }
    if (taxCents > totals.taxableCents) {
      throw new AppError(
        'VALIDATION',
        'The tax withheld would be more than the taxable pay. Enter the tax again.',
      );
    }
    const net = totals.taxableCents - taxCents - totals.postTaxCents;
    if (net < 0) {
      throw new AppError('VALIDATION', 'Deductions cannot be more than the pay left after tax.');
    }

    await tx
      .update(payslips)
      .set({
        lines,
        gross: toAmount(totals.grossCents),
        salarySacrificeSuper: toAmount(totals.sacrificeSuperCents),
        salarySacrificeOther: toAmount(totals.sacrificeOtherCents),
        postTaxDeductions: toAmount(totals.postTaxCents),
        taxWithheld: toAmount(taxCents),
        // Pay items change the taxable pay, so tax nobody typed is settled or asked for again.
        ...(payslip.taxManual ? {} : { taxNote: taxReason }),
        net: toAmount(net),
        superAmount: toAmount(superGuaranteeCents(totals.superableCents, payslip.superRate)),
        updatedBy: ctx.userId,
      })
      .where(and(eq(payslips.tenantId, ctx.tenantId), eq(payslips.id, payslip.id)));
    // The kinds of item, never their amounts or descriptions.
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'payslip',
      entityId: payslip.id,
      context: { payItems: input.items.map((item) => item.kind), taxRecalculated },
    });
    return { id: payslip.id, taxRecalculated, taxReason };
  });
}
