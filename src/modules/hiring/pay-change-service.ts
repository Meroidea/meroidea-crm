import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { employees, employmentContracts, users } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { statementsFor } from './compliance';
import { contractShape } from './contract-details-service';
import { emptyDetails } from './contract-fields';
import { agreementOn, changeWording, termChanges } from './pay-changes';
import type { PayChangeInput } from './schemas';
import { assertStillAhead, earliestPayChange, resolveTerms, sendContract } from './service';

/** The first day a change for this person could start. */
export async function getEarliestPayChange(ctx: TenantContext, employeeId: string) {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, (tx) => earliestPayChange(tx, employeeId));
}

/** Their age and how long they have worked here decide which junior rate can be used. */
async function aboutPerson(ctx: TenantContext, employeeId: string, startDate: string) {
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({
        dateOfBirth: employees.dateOfBirth,
        workingSince: sql<string | null>`min(${employmentContracts.startDate})::text`,
      })
      .from(employees)
      .leftJoin(
        employmentContracts,
        and(
          eq(employmentContracts.tenantId, employees.tenantId),
          eq(employmentContracts.employeeId, employees.id),
          eq(employmentContracts.status, 'accepted'),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .where(
        and(
          eq(employees.tenantId, ctx.tenantId),
          eq(employees.id, employeeId),
          isNull(employees.deletedAt),
        ),
      )
      .groupBy(employees.id),
  );
  return { dateOfBirth: row?.dateOfBirth ?? null, workingSince: row?.workingSince ?? startDate };
}

/**
 * Prepares a change to someone's pay conditions (ADR-135). It is a draft: nobody is told and
 * nothing changes until the business signs and sends it, and then the person signs too.
 */
export async function createPayChange(
  ctx: TenantContext,
  input: PayChangeInput,
): Promise<{ contractId: string; warnings: string[] }> {
  requirePermission(ctx, 'employees.manage');
  const { employeeId, changeReason, ...wanted } = input;
  const { terms, warnings } = await resolveTerms(
    ctx.tenant.country,
    wanted,
    await aboutPerson(ctx, employeeId, input.startDate),
  );

  return withRls(ctx, async (tx) => {
    const [employee] = await tx
      .select()
      .from(employees)
      .where(
        and(
          eq(employees.tenantId, ctx.tenantId),
          eq(employees.id, employeeId),
          isNull(employees.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!employee) throw new AppError('NOT_FOUND', 'That person was not found.');
    if (employee.status !== 'active') {
      throw new AppError('CONFLICT', 'Only someone who works here can have their pay changed.');
    }
    const agreements = await tx
      .select()
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.employeeId, employeeId),
          isNull(employmentContracts.deletedAt),
        ),
      );
    if (agreements.some((row) => row.supersedesId && ['draft', 'sent'].includes(row.status))) {
      throw new AppError(
        'CONFLICT',
        'Another change is already waiting. Withdraw it before starting a new one.',
      );
    }
    const before = agreementOn(agreements, input.startDate);
    if (!before) throw new AppError('CONFLICT', 'They have no accepted contract to change.');
    await assertStillAhead(tx, employeeId, input.startDate);
    if (input.startDate < before.startDate) {
      throw new AppError('VALIDATION', 'That is before they start work.', {
        startDate: ['Choose a day on or after they start work'],
      });
    }
    if ((before.employmentType === 'contractor') !== (terms.employmentType === 'contractor')) {
      throw new AppError(
        'VALIDATION',
        'Moving between employee and contractor is a new engagement. End this one and hire them again.',
        { employmentType: ['Not possible as a change to pay conditions'] },
      );
    }
    const after = { ...terms, currency: before.currency };
    // Stored amounts have two decimals; the typed ones may not.
    const twoPlaces = (value: string | null) => (value === null ? null : Number(value).toFixed(2));
    const comparable = {
      ...after,
      payRate: twoPlaces(after.payRate) ?? after.payRate,
      hoursPerWeek: twoPlaces(after.hoursPerWeek),
    };
    const changes = termChanges(before, comparable);
    if (changes.length === 0) {
      throw new AppError('VALIDATION', 'Nothing is different from their current pay conditions.');
    }

    // Statements belong to a kind of employment, so they are given when that is what changes.
    const statements =
      before.employmentType === terms.employmentType
        ? []
        : statementsFor(ctx.tenant.country, terms.employmentType);
    const [created] = await tx
      .insert(employmentContracts)
      .values({
        tenantId: ctx.tenantId,
        employeeId,
        supersedesId: before.id,
        changeReason,
        probationMonths: before.probationMonths,
        statements,
        details: emptyDetails(contractShape({ ...after, supersedesId: before.id })),
        body: changeWording({
          employerName: ctx.tenant.name,
          employerLegalName: ctx.tenant.legalName,
          employeeName: `${employee.firstName} ${employee.lastName}`,
          startDate: input.startDate,
          before,
          after: comparable,
          reason: changeReason,
          statements,
        }),
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
        ...after,
      })
      .returning({ id: employmentContracts.id });
    if (!created) throw new AppError('INTERNAL', 'Could not save the change.');
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'employment_contract',
      entityId: created.id,
      // Which conditions change, not the amounts: pay stays out of the audit log.
      context: {
        employeeId,
        supersedes: before.id,
        startDate: input.startDate,
        fields: changes.map((change) => change.label),
        warnings,
      },
    });
    return { contractId: created.id, warnings };
  });
}

const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The business signs a change and sends it to the person, in one step. */
export async function signPayChange(
  ctx: TenantContext,
  input: { id: string; fullName: string },
  ip: string | null,
): Promise<{ emailed: true } | { emailed: false; link: string }> {
  requirePermission(ctx, 'employees.manage');
  // Platform support helps from inside a business but never signs on its behalf.
  if (ctx.isSupport) {
    throw new AppError('FORBIDDEN', 'Someone from the business has to sign this.');
  }
  const signer = await withRls(ctx, async (tx) => {
    const [row] = await tx
      .select({ fullName: users.fullName })
      .from(users)
      .where(eq(users.id, ctx.userId))
      .limit(1);
    const [change] = await tx
      .select({ supersedesId: employmentContracts.supersedesId })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.id, input.id),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .limit(1);
    if (!change?.supersedesId) throw new AppError('NOT_FOUND', 'That change was not found.');
    return row?.fullName ?? '';
  });
  if (plain(signer) !== plain(input.fullName)) {
    throw new AppError('VALIDATION', 'The name does not match your own.', {
      fullName: [`Type your name as it appears on your login: ${signer}`],
    });
  }
  return sendContract(ctx, input.id, { fullName: input.fullName.trim(), ip });
}
