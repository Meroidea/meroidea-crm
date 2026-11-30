import 'server-only';

import { sql } from 'drizzle-orm';

import { AppError } from '@/lib/errors';
import { recordSuperPaymentInBooks } from '@/modules/books/hooks';
import { ledgerCall } from '@/modules/books/ledger-call';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import type {
  MarkSuperReceivedInput,
  PostSuperPaymentInput,
  RecordSuperPaymentInput,
  VoidSuperPaymentInput,
} from './schemas';

/**
 * Payday Super: super paid to funds, recorded against released payslips (ADR-100). The
 * database functions check the permission, the amounts and what each payslip still owes; these
 * add the books and the audit row in the same transaction.
 */

function assertMayPostToBooks(ctx: TenantContext) {
  if (!hasPermission(ctx, 'books.record') || !hasPermission(ctx, 'books.view_payroll')) {
    throw new AppError(
      'FORBIDDEN',
      'Recording super in the books needs permission to record transactions and see payroll there.',
    );
  }
}

export async function recordSuperPayment(
  ctx: TenantContext,
  input: RecordSuperPaymentInput,
): Promise<{ id: string; ledgerEntryId: string | null }> {
  requirePermission(ctx, 'payroll.manage');
  if (input.bankAccountId) assertMayPostToBooks(ctx);
  return withRls(ctx, async (tx) => {
    const items = JSON.stringify(
      input.items.map((item) => ({ payslip_id: item.payslipId, amount: item.amount })),
    );
    const [row] = await ledgerCall<{ id: string }>(
      tx,
      sql`select app.super_record_payment(${input.sentOn}::date, ${input.receivedOn}::date,
            ${input.method}, ${input.reference}, ${input.note}, ${items}::jsonb) as id`,
    );
    if (!row?.id) throw new AppError('INTERNAL', 'Could not record the payment.');
    const ledgerEntryId = input.bankAccountId
      ? await recordSuperPaymentInBooks(tx, row.id, input.bankAccountId)
      : null;
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'super_payment',
      entityId: row.id,
      context: {
        payslips: input.items.length,
        method: input.method,
        received: input.receivedOn !== null,
        inBooks: ledgerEntryId !== null,
      },
    });
    return { id: row.id, ledgerEntryId };
  });
}

export async function markSuperReceived(
  ctx: TenantContext,
  input: MarkSuperReceivedInput,
): Promise<{ ok: true }> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, async (tx) => {
    await ledgerCall(
      tx,
      sql`select app.super_mark_received(${input.paymentId}::uuid, ${input.receivedOn}::date)`,
    );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'super_payment',
      entityId: input.paymentId,
      context: { event: 'received', receivedOn: input.receivedOn },
    });
    return { ok: true as const };
  });
}

export async function voidSuperPayment(
  ctx: TenantContext,
  input: VoidSuperPaymentInput,
): Promise<{ ok: true }> {
  requirePermission(ctx, 'payroll.manage');
  return withRls(ctx, async (tx) => {
    await ledgerCall(
      tx,
      sql`select app.super_void_payment(${input.paymentId}::uuid, ${input.reason})`,
    );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'super_payment',
      entityId: input.paymentId,
      context: { event: 'voided' },
    });
    return { ok: true as const };
  });
}

/** Records in the books a payment made before the books were set up, or by someone without them. */
export async function postSuperPayment(
  ctx: TenantContext,
  input: PostSuperPaymentInput,
): Promise<{ ledgerEntryId: string }> {
  requirePermission(ctx, 'payroll.manage');
  assertMayPostToBooks(ctx);
  return withRls(ctx, async (tx) => {
    const ledgerEntryId = await recordSuperPaymentInBooks(tx, input.paymentId, input.bankAccountId);
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'ledger_entry',
      entityId: ledgerEntryId,
      context: { kind: 'super_payment', paymentId: input.paymentId },
    });
    return { ledgerEntryId };
  });
}
