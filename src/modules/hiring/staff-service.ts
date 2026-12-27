import 'server-only';

import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import {
  departments,
  employeePayrollDetails,
  employees,
  employmentContracts,
  tenantMemberships,
} from '@/db/schema';
import { ageOn } from '@/lib/age';
import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { encryptField } from '@/server/crypto';
import { withRls, type Tx } from '@/server/db/with-rls';

import { payrollBinding } from './service';
import type {
  EmployeeStpInput,
  EndEmploymentInput,
  TaxFileNumberInput,
  UpdateProfileInput,
} from './staff-schemas';

async function assertNameFree(tx: Tx, ctx: TenantContext, name: string, exceptId?: string) {
  const [clash] = await tx
    .select({ id: departments.id })
    .from(departments)
    .where(
      and(
        eq(departments.tenantId, ctx.tenantId),
        isNull(departments.deletedAt),
        sql`lower(${departments.name}) = lower(${name})`,
        exceptId ? ne(departments.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash) {
    throw new AppError('CONFLICT', 'A department with that name already exists.', {
      name: ['Choose a different name'],
    });
  }
}

async function assertDepartment(tx: Tx, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select({ id: departments.id })
    .from(departments)
    .where(
      and(
        eq(departments.tenantId, ctx.tenantId),
        eq(departments.id, id),
        isNull(departments.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', 'That department was not found.');
}

async function loadEmployee(tx: Tx, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select()
    .from(employees)
    .where(
      and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, id), isNull(employees.deletedAt)),
    )
    .limit(1)
    .for('update');
  if (!row) throw new AppError('NOT_FOUND', 'That person was not found.');
  return row;
}

/** Whether they have accepted a contract, which fixes their name, email and phone (ADR-134). */
async function hasAccepted(tx: Tx, ctx: TenantContext, employeeId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: employmentContracts.id })
    .from(employmentContracts)
    .where(
      and(
        eq(employmentContracts.tenantId, ctx.tenantId),
        eq(employmentContracts.employeeId, employeeId),
        isNotNull(employmentContracts.acceptedAt),
      ),
    )
    .limit(1);
  return Boolean(row);
}

const FIXED_FIELDS = ['firstName', 'lastName', 'email', 'phone'] as const;

/** Whether a staff member is younger than the business lets its logins be (ADR-131). */
function tooYoung(ctx: TenantContext, dateOfBirth: string | null): boolean {
  const age = dateOfBirth ? ageOn(dateOfBirth, zonedToday(ctx.tenant.timezone)) : null;
  return age !== null && age < ctx.tenant.minimumUserAge;
}

export async function createDepartment(ctx: TenantContext, name: string): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    await assertNameFree(tx, ctx, name);
    const [created] = await tx
      .insert(departments)
      .values({ tenantId: ctx.tenantId, name, createdBy: ctx.userId, updatedBy: ctx.userId })
      .returning({ id: departments.id });
    if (!created) throw new AppError('INTERNAL', 'Could not create the department.');
    await audit(tx, ctx, { action: 'create', entityType: 'department', entityId: created.id });
    return created;
  });
}

export async function renameDepartment(
  ctx: TenantContext,
  input: { id: string; name: string },
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    await assertDepartment(tx, ctx, input.id);
    await assertNameFree(tx, ctx, input.name, input.id);
    await tx
      .update(departments)
      .set({ name: input.name, updatedBy: ctx.userId })
      .where(and(eq(departments.tenantId, ctx.tenantId), eq(departments.id, input.id)));
    await audit(tx, ctx, { action: 'update', entityType: 'department', entityId: input.id });
    return { id: input.id };
  });
}

/** Removes a department. Its people are kept and simply become unassigned. */
export async function deleteDepartment(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    await assertDepartment(tx, ctx, id);
    await tx
      .update(employees)
      .set({ departmentId: null, updatedBy: ctx.userId })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.departmentId, id)));
    await tx
      .update(departments)
      .set({ deletedAt: new Date(), updatedBy: ctx.userId })
      .where(and(eq(departments.tenantId, ctx.tenantId), eq(departments.id, id)));
    await audit(tx, ctx, { action: 'delete', entityType: 'department', entityId: id });
    return { id };
  });
}

export async function assignDepartment(
  ctx: TenantContext,
  input: { employeeId: string; departmentId: string | null },
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const employee = await loadEmployee(tx, ctx, input.employeeId);
    if (input.departmentId) await assertDepartment(tx, ctx, input.departmentId);
    if (employee.departmentId === input.departmentId) return { id: employee.id };
    await tx
      .update(employees)
      .set({ departmentId: input.departmentId, updatedBy: ctx.userId })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, employee.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee',
      entityId: employee.id,
      changes: { departmentId: [employee.departmentId, input.departmentId] },
    });
    return { id: employee.id };
  });
}

export async function updateEmployeeProfile(
  ctx: TenantContext,
  input: UpdateProfileInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const employee = await loadEmployee(tx, ctx, input.id);
    if (input.departmentId) await assertDepartment(tx, ctx, input.departmentId);

    // Their own login would close the moment this saved, and nobody here could undo it (ADR-131).
    if (employee.userId === ctx.userId && !ctx.isSupport && tooYoung(ctx, input.dateOfBirth)) {
      throw new AppError('VALIDATION', 'Check your date of birth.', {
        dateOfBirth: [`Logins here are for people ${ctx.tenant.minimumUserAge} or older`],
      });
    }

    const { id, ...fields } = input;
    const next = { ...fields, email: fields.email.toLowerCase() };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
      (key) => (employee[key] ?? null) !== (next[key] ?? null),
    );
    if (changed.length === 0) return { id };
    // The database refuses this too (ADR-134). A phone that was never recorded may be added once.
    const fixed = FIXED_FIELDS.filter(
      (key) => changed.includes(key) && !(key === 'phone' && !employee.phone),
    );
    if (fixed.length > 0 && (await hasAccepted(tx, ctx, id))) {
      throw new AppError(
        'CONFLICT',
        'Name, email and phone can’t be changed once someone has accepted their contract. To use another email, end their employment and hire them again.',
        Object.fromEntries(fixed.map((key) => [key, ['Fixed when they accepted their contract']])),
      );
    }
    // A login chosen at hire is created for this address when the offer is accepted (ADR-048).
    // Moving it to another address decides who gets that login, which is for people who manage
    // logins, not only employee records.
    if (
      changed.includes('email') &&
      employee.loginRoleId &&
      !employee.userId &&
      !hasPermission(ctx, 'users.manage')
    ) {
      throw new AppError(
        'FORBIDDEN',
        'This person gets a login when they accept their offer. Ask someone who manages logins to change their email.',
      );
    }

    await tx
      .update(employees)
      .set({ ...next, updatedBy: ctx.userId })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, id)));
    // Which fields changed, not their values: the audit log is no place for an address or a
    // date of birth.
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee',
      entityId: id,
      context: { fields: changed },
    });
    return { id };
  });
}

/** Marks someone as no longer employed from a given day. Their records are kept. */
export async function endEmployment(
  ctx: TenantContext,
  input: EndEmploymentInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const employee = await loadEmployee(tx, ctx, input.id);
    if (employee.status !== 'active') {
      throw new AppError(
        'CONFLICT',
        employee.status === 'ended'
          ? 'This person’s employment has already ended.'
          : 'This person has not accepted an offer yet. Withdraw the offer, then remove them instead.',
      );
    }
    await tx
      .update(employees)
      .set({
        status: 'ended',
        endedOn: input.endedOn,
        endReason: input.reason,
        cessationType: input.cessationType,
        updatedBy: ctx.userId,
      })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, employee.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee',
      entityId: employee.id,
      changes: { status: ['active', 'ended'] },
      context: { endedOn: input.endedOn, cessationType: input.cessationType },
    });
    return { id: employee.id };
  });
}

/**
 * Ties an employee record to the workspace login the same person signs in with. This is what
 * lets their roster shifts be paid at their contract rate and lets them see their own payslips.
 */
export async function linkEmployeeLogin(
  ctx: TenantContext,
  input: { employeeId: string; userId: string | null },
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const employee = await loadEmployee(tx, ctx, input.employeeId);
    if (input.userId && tooYoung(ctx, employee.dateOfBirth)) {
      throw new AppError(
        'CONFLICT',
        `Logins here are for people ${ctx.tenant.minimumUserAge} or older, and this person’s staff record says they are younger.`,
      );
    }
    if (input.userId) {
      const [member] = await tx
        .select({ id: tenantMemberships.id })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, ctx.tenantId),
            eq(tenantMemberships.userId, input.userId),
            eq(tenantMemberships.status, 'active'),
          ),
        )
        .limit(1);
      if (!member)
        throw new AppError('NOT_FOUND', 'That login is not an active member of this workspace.');
      const [taken] = await tx
        .select({ id: employees.id })
        .from(employees)
        .where(
          and(
            eq(employees.tenantId, ctx.tenantId),
            eq(employees.userId, input.userId),
            isNull(employees.deletedAt),
            ne(employees.id, employee.id),
          ),
        )
        .limit(1);
      if (taken) {
        throw new AppError('CONFLICT', 'That login is already linked to another employee.');
      }
    }
    await tx
      .update(employees)
      .set({ userId: input.userId, updatedBy: ctx.userId })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, employee.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee',
      entityId: employee.id,
      changes: { userId: [employee.userId, input.userId] },
    });
    return { id: employee.id };
  });
}

/**
 * Takes someone off the staff list who was hired but never started: their offer was declined,
 * withdrawn or never sent. They were never employed, so nothing ends; the record and its
 * contracts are set aside (soft deleted) and the removal is audited. An offer still out for
 * acceptance must be withdrawn first, so the link stops working before they disappear.
 */
export async function removePendingHire(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const employee = await loadEmployee(tx, ctx, id);
    if (employee.status !== 'pending') {
      throw new AppError(
        'CONFLICT',
        'Only someone who has not accepted an offer can be removed. End their employment instead.',
      );
    }
    const contracts = await tx
      .select({ id: employmentContracts.id, status: employmentContracts.status })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.employeeId, employee.id),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .for('update');
    if (contracts.some((contract) => contract.status === 'sent')) {
      throw new AppError('CONFLICT', 'Their offer is still out. Withdraw it first.');
    }
    const now = new Date();
    if (contracts.length > 0) {
      await tx
        .update(employmentContracts)
        .set({ deletedAt: now, updatedBy: ctx.userId })
        .where(
          and(
            eq(employmentContracts.tenantId, ctx.tenantId),
            inArray(
              employmentContracts.id,
              contracts.map((contract) => contract.id),
            ),
          ),
        );
    }
    await tx
      .update(employees)
      .set({ deletedAt: now, updatedBy: ctx.userId })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, employee.id)));
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'employee',
      entityId: employee.id,
      context: { neverStarted: true, contracts: contracts.map((contract) => contract.status) },
    });
    return { id: employee.id };
  });
}

/**
 * Records or corrects someone's tax file number, for example from a paper declaration (ADR-134).
 * It is encrypted before it reaches the database, and the audit log says only that it changed.
 */
export async function setTaxFileNumber(
  ctx: TenantContext,
  input: TaxFileNumberInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  requirePermission(ctx, 'employees.view_sensitive');
  return withRls(ctx, async (tx) => {
    // Locks the person's row, so two people saving at once cannot both add a first number.
    const employee = await loadEmployee(tx, ctx, input.id);
    const [contract] = await tx
      .select({ employmentType: employmentContracts.employmentType })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.employeeId, employee.id),
          isNull(employmentContracts.deletedAt),
          isNotNull(employmentContracts.acceptedAt),
        ),
      )
      .orderBy(desc(employmentContracts.createdAt))
      .limit(1);
    if (!contract) {
      throw new AppError('CONFLICT', 'A TFN can be recorded once they accept their contract.');
    }
    if (contract.employmentType === 'contractor') {
      throw new AppError('CONFLICT', 'Contractors invoice with an ABN, so no TFN is kept.');
    }

    const mine = and(
      eq(employeePayrollDetails.tenantId, ctx.tenantId),
      eq(employeePayrollDetails.employeeId, employee.id),
    );
    const [existing] = await tx
      .select({ tfn: employeePayrollDetails.taxFileNumberCiphertext })
      .from(employeePayrollDetails)
      .where(mine)
      .limit(1);
    const taxFileNumberCiphertext = encryptField(
      input.taxFileNumber,
      payrollBinding(ctx.tenantId, employee.id, 'tfn'),
    );
    if (existing) {
      await tx.update(employeePayrollDetails).set({ taxFileNumberCiphertext }).where(mine);
    } else {
      await tx
        .insert(employeePayrollDetails)
        .values({ tenantId: ctx.tenantId, employeeId: employee.id, taxFileNumberCiphertext });
    }
    await audit(tx, ctx, {
      action: existing?.tfn ? 'update' : 'create',
      entityType: 'employee_payroll_details',
      entityId: employee.id,
      context: { fields: ['taxFileNumber'] },
    });
    return { id: employee.id };
  });
}

/**
 * The details Single Touch Payroll reports about a person (ADR-097). A tax treatment code chosen
 * by hand says what was declared on the TFN declaration, so it needs the sensitive-details
 * permission as well.
 */
export async function updateEmployeeStp(
  ctx: TenantContext,
  input: EmployeeStpInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const employee = await loadEmployee(tx, ctx, input.id);
    const { id, ...fields } = input;
    if (
      (fields.taxTreatmentCode ?? null) !== (employee.taxTreatmentCode ?? null) &&
      !hasPermission(ctx, 'employees.view_sensitive')
    ) {
      throw new AppError(
        'FORBIDDEN',
        'Choosing a tax treatment code needs permission to see staff tax details.',
      );
    }
    const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter(
      (key) => (employee[key] ?? null) !== (fields[key] ?? null),
    );
    if (changed.length === 0) return { id };
    await tx
      .update(employees)
      .set({ ...fields, updatedBy: ctx.userId })
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, id)));
    // Which fields changed, never an address or a tax code.
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employee',
      entityId: id,
      context: { stpFields: changed },
    });
    return { id };
  });
}
