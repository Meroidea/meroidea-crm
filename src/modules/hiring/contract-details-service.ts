import 'server-only';

import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import { employees, employmentContracts } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import {
  clausesFor,
  fieldsFor,
  startingDetails,
  type ContractDetails,
  type ContractShape,
} from './contract-fields';
import { contractWording } from './contract-view';

type ContractRow = typeof employmentContracts.$inferSelect;

export const contractShape = (
  contract: Pick<ContractRow, 'employmentType' | 'payBasis' | 'awardCode' | 'supersedesId'>,
): ContractShape => ({
  employmentType: contract.employmentType,
  payBasis: contract.payBasis,
  awardCode: contract.awardCode,
  change: contract.supersedesId !== null,
});

/** The agreement a change takes over from; null for a hire. */
export async function agreementBefore(tx: Tx, contract: ContractRow): Promise<ContractRow | null> {
  if (!contract.supersedesId) return null;
  const [before] = await tx
    .select()
    .from(employmentContracts)
    .where(
      and(
        eq(employmentContracts.tenantId, contract.tenantId),
        eq(employmentContracts.id, contract.supersedesId),
      ),
    )
    .limit(1);
  return before ?? null;
}

/** Details for a new hire's contract, from what this business filled in before. */
export async function detailsToStartFrom(
  tx: Tx,
  ctx: TenantContext,
  shape: ContractShape,
  positionTitle: string,
  known: ContractDetails['fields'],
): Promise<ContractDetails> {
  const contractor = shape.employmentType === 'contractor';
  const earlier = (...more: ReturnType<typeof sql>[]) =>
    tx
      .select({ details: employmentContracts.details })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          isNull(employmentContracts.deletedAt),
          isNull(employmentContracts.supersedesId),
          isNotNull(employmentContracts.details),
          sql`(${employmentContracts.employmentType} = 'contractor') = ${contractor}`,
          ...more,
        ),
      )
      .orderBy(desc(employmentContracts.createdAt))
      .limit(1);
  const [[samePosition], [latest]] = [
    await earlier(sql`lower(${employmentContracts.positionTitle}) = lower(${positionTitle})`),
    await earlier(),
  ];
  return startingDetails(
    shape,
    { samePosition: samePosition?.details ?? null, latest: latest?.details ?? null },
    known,
  );
}

/**
 * Saves what fills a draft's placeholders and the clauses chosen for it (ADR-138). Only details
 * this kind of contract asks for are kept, so nothing hidden can end up in the wording later.
 */
export async function saveContractDetails(
  ctx: TenantContext,
  input: { id: string; details: ContractDetails },
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const [contract] = await tx
      .select()
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.id, input.id),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!contract) throw new AppError('NOT_FOUND', 'That contract was not found.');
    if (contract.status !== 'draft') {
      throw new AppError('CONFLICT', 'This contract has been sent, so its wording is fixed.');
    }
    const shape = contractShape(contract);
    const allowed = new Set(clausesFor(shape).map((clause) => clause.key));
    const clauses = input.details.clauses.filter((key) => allowed.has(key));
    const details: ContractDetails = {
      fields: Object.fromEntries(
        fieldsFor(shape, clauses).flatMap(({ key }) => {
          const value = input.details.fields[key]?.trim();
          return value ? [[key, value]] : [];
        }),
      ),
      clauses,
      extra: input.details.extra,
    };

    let body = contract.body;
    if (contract.supersedesId) {
      // A change carries its wording from the start, so it is written again with the details.
      const [employee] = await tx
        .select()
        .from(employees)
        .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, contract.employeeId)))
        .limit(1);
      const before = await agreementBefore(tx, contract);
      if (!employee || !before) throw new AppError('NOT_FOUND', 'That contract was not found.');
      body = contractWording({ ...contract, details }, employee, ctx.tenant, before);
    }
    await tx
      .update(employmentContracts)
      .set({ details, body, updatedBy: ctx.userId })
      .where(
        and(eq(employmentContracts.tenantId, ctx.tenantId), eq(employmentContracts.id, input.id)),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employment_contract',
      entityId: input.id,
      // What was filled in, not the text itself: the contract keeps that.
      context: {
        details: Object.keys(details.fields),
        clauses: details.clauses,
        extraTerms: details.extra.length,
      },
    });
    return { id: input.id };
  });
}
