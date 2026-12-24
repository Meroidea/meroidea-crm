import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { employeePayrollDetails, employees, employmentContracts, roles } from '@/db/schema';
import { addDaysToDate, zonedDateToInstant } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { formatCalendarDate } from '@/lib/format';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { createLinkToken, decryptField } from '@/server/crypto';
import { withRls, type Tx } from '@/server/db/with-rls';
import { sendEmail } from '@/server/email';
import { serverEnv } from '@/server/env';
import { getAwardRates, isFairWorkConfigured } from '@/server/fair-work';

import type { AwardRateSchedule } from './award-rates';
import { ageAt, ageProblem, monthsBetween } from './award-choice';
import { checkOffer, statementsFor } from './compliance';
import { contractShape, detailsToStartFrom } from './contract-details-service';
import { emptyDetails, missingDetails } from './contract-fields';
import { contractWording } from './contract-view';
import { normalizeDigits } from './identifiers';
import { getPayPeriod } from './profile-queries';
import type { CreateHireInput, PayChangeInput } from './schemas';
import type { RevealedPayroll } from './types';
import { renderEmail } from '@/server/email-template';

const UNDER_18 =
  'They are under 18. State and territory rules may limit the hours and kinds of work they can do, or need a permit or a parent’s consent. Check these before they start.';

/** How long a new hire has to open their link and respond. */
const LINK_DAYS = 14;

/** What binds a ciphertext to its row; must match what the public path encrypted with. */
export const payrollBinding = (tenantId: string, employeeId: string, field: string) =>
  `${tenantId}:${employeeId}:${field}`;

/**
 * The terms as they will be stored, checked against the law and the award. The minimum rate is
 * read from the pay database here, on the server, so a figure from the browser is never trusted
 * over it.
 */
export async function resolveTerms(
  country: string | null,
  input: Omit<PayChangeInput, 'employeeId' | 'changeReason'>,
  person: {
    dateOfBirth: string | null;
    /** The day they started working here; the start date itself for a new hire. */
    workingSince: string;
  },
) {
  const contractor = input.employmentType === 'contractor';

  let minimumRate = contractor ? null : input.minimumRate;
  let rateSource: 'fair_work' | 'manual' | 'none' = minimumRate ? 'manual' : 'none';
  let rateSchedule: AwardRateSchedule | null = null;
  if (
    input.employmentType !== 'contractor' &&
    input.awardCode &&
    input.classificationRef &&
    isFairWorkConfigured()
  ) {
    // The minimum depends on the kind of employment: a casual's includes the casual loading.
    rateSchedule = await getAwardRates(
      input.awardCode,
      input.classificationRef,
      input.employmentType,
      // A start after the yearly increase is held to the new rates, once they are published.
      input.startDate,
    );
    if (rateSchedule?.employeeKind === 'junior') {
      const problem = ageProblem(
        { kind: 'junior', label: input.classification ?? '' },
        ageAt(person.dateOfBirth, input.startDate),
        monthsBetween(person.workingSince, input.startDate),
      );
      if (problem) {
        throw new AppError('VALIDATION', `${problem}.`, { classification: [problem] });
      }
    }
    if (rateSchedule?.minimumHourly) {
      minimumRate = rateSchedule.minimumHourly;
      rateSource = 'fair_work';
    }
  }

  const terms = {
    employmentType: input.employmentType,
    startDate: input.startDate,
    endDate: input.endDate,
    // Casual hours vary and a contractor has none; a value left in a hidden field is dropped.
    hoursPerWeek: input.employmentType === 'casual' || contractor ? null : input.hoursPerWeek,
    payBasis: input.payBasis,
    payRate: input.payRate,
    awardCode: contractor ? null : input.awardCode,
    classification: contractor ? null : input.classification,
    minimumRate,
    belowMinimumReason: input.belowMinimumReason,
    contractorAbn: contractor && input.contractorAbn ? normalizeDigits(input.contractorAbn) : null,
  };
  const { errors, warnings } = checkOffer(country, {
    ...terms,
    minimumAnnual: rateSchedule?.baseAnnual ?? null,
    minimumIncludesCasualLoading: input.employmentType === 'casual' && rateSource === 'fair_work',
  });
  const age = ageAt(person.dateOfBirth, input.startDate);
  if (country === 'AU' && !contractor && age !== null && age < 18) warnings.push(UNDER_18);
  if (Object.keys(errors).length > 0) {
    throw new AppError(
      'VALIDATION',
      'Some of these terms need fixing before you can continue.',
      errors,
    );
  }

  return {
    warnings,
    terms: {
      ...terms,
      positionTitle: input.positionTitle,
      awardName: contractor ? null : input.awardName,
      classificationRef: contractor ? null : input.classificationRef,
      rateSource,
      rateSchedule,
    },
  };
}

/**
 * Records a new hire and a draft contract. Nothing is sent yet: the admin reviews the wording
 * and any warnings first. The minimum rate is read from the pay database here, on the server,
 * whenever it is connected, so a figure typed or altered in the browser is never trusted over it.
 */
export async function createHire(
  ctx: TenantContext,
  input: CreateHireInput,
): Promise<{
  employeeId: string;
  /** The Employee ID the database gave the new hire. */
  employeeNumber: number;
  contractId: string;
  warnings: string[];
}> {
  requirePermission(ctx, 'employees.manage');
  // Choosing a login for them is giving someone access, which is users.manage's to decide.
  if (input.loginRoleId) requirePermission(ctx, 'users.manage');
  if (input.dateOfBirth && input.dateOfBirth >= input.startDate) {
    throw new AppError('VALIDATION', 'Check their date of birth.', {
      dateOfBirth: ['This is after the day they start'],
    });
  }
  const { terms, warnings } = await resolveTerms(ctx.tenant.country, input, {
    dateOfBirth: input.dateOfBirth,
    workingSince: input.startDate,
  });
  const payPeriod = await getPayPeriod(ctx);
  const payCycle = payPeriod && ({ 7: 'Weekly', 14: 'Fortnightly' } as const)[payPeriod.days];

  return withRls(ctx, async (tx) => {
    if (input.loginRoleId) {
      const [role] = await tx
        .select({ key: roles.key })
        .from(roles)
        .where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.id, input.loginRoleId)))
        .limit(1);
      // The Admin role is given deliberately from Settings → Team, never through hiring.
      if (!role || role.key === 'owner') {
        throw new AppError('VALIDATION', 'Choose the login they will get.', {
          loginRoleId: ['Choose Staff, Manager or no login'],
        });
      }
    }
    const [employee] = await tx
      .insert(employees)
      .values({
        tenantId: ctx.tenantId,
        loginRoleId: input.loginRoleId,
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email.toLowerCase(),
        phone: input.phone,
        dateOfBirth: input.dateOfBirth,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .returning({ id: employees.id, employeeNumber: employees.employeeNumber });
    if (!employee) throw new AppError('INTERNAL', 'Could not save the new hire.');

    const details = await detailsToStartFrom(
      tx,
      ctx,
      contractShape({ ...terms, supersedesId: null }),
      input.positionTitle,
      payCycle ? { payCycle } : {},
    );
    const [contract] = await tx
      .insert(employmentContracts)
      .values({
        tenantId: ctx.tenantId,
        employeeId: employee.id,
        currency: ctx.tenant.currency,
        probationMonths: input.employmentType === 'contractor' ? null : input.probationMonths,
        statements: statementsFor(ctx.tenant.country, input.employmentType),
        details,
        createdBy: ctx.userId,
        updatedBy: ctx.userId,
        ...terms,
      })
      .returning({ id: employmentContracts.id });
    if (!contract) throw new AppError('INTERNAL', 'Could not save the contract.');

    await audit(tx, ctx, {
      action: 'create',
      entityType: 'employee',
      entityId: employee.id,
      // The warnings shown at the time are part of the record of what the admin decided.
      context: {
        contractId: contract.id,
        employeeNumber: employee.employeeNumber,
        employmentType: input.employmentType,
        rateSource: terms.rateSource,
        warnings,
        loginRoleId: input.loginRoleId,
      },
    });
    return {
      employeeId: employee.id,
      employeeNumber: employee.employeeNumber,
      contractId: contract.id,
      warnings,
    };
  });
}

function offerEmail(input: {
  firstName: string;
  employerName: string;
  color: string | null;
  link: string;
}) {
  return {
    subject: `Your offer from ${input.employerName}`,
    ...renderEmail({
      sender: { kind: 'business', name: input.employerName, color: input.color },
      preheader: `${input.employerName} has sent you an offer to review and accept.`,
      heading: `Your offer from ${input.employerName}`,
      blocks: [
        { type: 'paragraph', text: `Hi ${input.firstName},` },
        {
          type: 'paragraph',
          text: `${input.employerName} has sent you an offer to review and accept. You can read it in full, ask questions before you decide, and accept it online.`,
        },
        { type: 'button', label: 'Review your offer', url: input.link },
        {
          type: 'note',
          text: `This link is personal to you and expires in ${LINK_DAYS} days. Please don't forward it.`,
        },
      ],
      reason: `You received this because ${input.employerName} is offering you a role.`,
    }),
  };
}

function payChangeEmail(input: {
  firstName: string;
  employerName: string;
  color: string | null;
  link: string;
}) {
  return {
    subject: `A change to your pay conditions at ${input.employerName}`,
    ...renderEmail({
      sender: { kind: 'business', name: input.employerName, color: input.color },
      preheader: `${input.employerName} has signed a change to your pay conditions for you to review.`,
      heading: 'A change to your pay conditions',
      blocks: [
        { type: 'paragraph', text: `Hi ${input.firstName},` },
        {
          type: 'paragraph',
          text: `${input.employerName} has proposed a change to your pay conditions and signed it. Read it in full, then sign or decline it. Nothing changes unless you sign.`,
        },
        { type: 'button', label: 'Review the change', url: input.link },
        {
          type: 'note',
          text: `This link is personal to you. It expires in ${LINK_DAYS} days, or at the end of the day the change starts if that is sooner. Please don't forward it.`,
        },
      ],
      reason: `You received this because you work at ${input.employerName}.`,
    }),
  };
}

/** The first day a change could start: not in the past, and not inside a period already paid. */
export async function earliestPayChange(tx: Tx, employeeId: string): Promise<string> {
  const [row] = (await tx.execute(
    sql`select app.earliest_pay_change(${employeeId}::uuid)::text as day`,
  )) as unknown as { day: string | null }[];
  if (!row?.day) throw new AppError('NOT_FOUND', 'That person was not found.');
  return row.day;
}

export async function assertStillAhead(tx: Tx, employeeId: string, startDate: string) {
  const earliest = await earliestPayChange(tx, employeeId);
  if (startDate >= earliest) return;
  const message = `Pay conditions can’t change for days that have passed or been paid. The earliest is ${formatCalendarDate(earliest)}.`;
  throw new AppError('VALIDATION', message, { startDate: [message] });
}

/**
 * Freezes the wording, issues a fresh one-time link and emails it. Sending again replaces the
 * previous link. The link is returned so the admin can pass it on when email is not set up or
 * the message could not be sent; it is the only time the secret exists outside the email.
 */
export async function sendContract(
  ctx: TenantContext,
  contractId: string,
  /** The business's signature, which a change to pay conditions must carry (ADR-135). */
  signature?: { fullName: string; ip: string | null },
): Promise<{ emailed: true } | { emailed: false; link: string }> {
  requirePermission(ctx, 'employees.manage');
  const { token, hash } = createLinkToken();

  const sent = await withRls(ctx, async (tx) => {
    const [contract] = await tx
      .select()
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.id, contractId),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!contract) throw new AppError('NOT_FOUND', 'That contract was not found.');
    if (contract.status !== 'draft' && contract.status !== 'sent') {
      throw new AppError('CONFLICT', 'This contract has already been answered or withdrawn.');
    }
    const [employee] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.tenantId, ctx.tenantId), eq(employees.id, contract.employeeId)))
      .limit(1);
    if (!employee) throw new AppError('NOT_FOUND', 'That contract was not found.');

    if (contract.status === 'draft') {
      const shape = contractShape(contract);
      const missing = missingDetails(shape, contract.details ?? emptyDetails(shape));
      if (missing.length > 0) {
        throw new AppError(
          'VALIDATION',
          `Fill in the missing details first: ${missing.map((field) => field.label.toLowerCase()).join(', ')}.`,
        );
      }
    }

    const now = new Date();
    let expires = new Date(now.getTime() + LINK_DAYS * 86_400_000);
    if (contract.supersedesId) {
      if (!contract.employerSignedAt && !signature) {
        throw new AppError('CONFLICT', 'Sign the change yourself before sending it.');
      }
      if (employee.status !== 'active') {
        throw new AppError('CONFLICT', 'Only someone who works here can have their pay changed.');
      }
      await assertStillAhead(tx, contract.employeeId, contract.startDate);
      // Signing after the day it starts would change pay for a day already gone.
      const dayAfter = zonedDateToInstant(
        ctx.tenant.timezone,
        addDaysToDate(contract.startDate, 1),
      );
      if (dayAfter < expires) expires = dayAfter;
    }
    await tx
      .update(employmentContracts)
      .set({
        status: 'sent',
        ...(contract.supersedesId && !contract.employerSignedAt && signature
          ? {
              employerSignedAt: now,
              employerSignedBy: ctx.userId,
              employerSignedName: signature.fullName,
              employerSignedIp: signature.ip,
            }
          : {}),
        // Wording is frozen the first time it is sent; a re-send delivers the same text.
        body: contract.body ?? contractWording(contract, employee, ctx.tenant),
        tokenHash: hash,
        tokenExpiresAt: expires,
        sentAt: now,
        sentBy: ctx.userId,
        updatedBy: ctx.userId,
      })
      .where(
        and(eq(employmentContracts.tenantId, ctx.tenantId), eq(employmentContracts.id, contractId)),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employment_contract',
      entityId: contractId,
      changes: { status: [contract.status, 'sent'] },
    });
    return {
      email: employee.email,
      firstName: employee.firstName,
      change: contract.supersedesId ? contract.startDate : null,
    };
  });

  const link = `${serverEnv().APP_URL}/offer/${token}`;
  const result = await sendEmail({
    to: sent.email,
    ...(sent.change ? payChangeEmail : offerEmail)({
      firstName: sent.firstName,
      employerName: ctx.tenant.name,
      color: ctx.tenant.primaryColor,
      link,
    }),
  });
  // Once the offer is in the hire's inbox, the admin holding the link too could accept it, and
  // enter bank details, in the hire's name.
  return result.sent ? { emailed: true } : { emailed: false, link };
}

export async function withdrawContract(
  ctx: TenantContext,
  contractId: string,
): Promise<{ id: string }> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const [contract] = await tx
      .select({
        status: employmentContracts.status,
        supersedesId: employmentContracts.supersedesId,
      })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.id, contractId),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!contract) throw new AppError('NOT_FOUND', 'That contract was not found.');
    // A change can be dropped before it is sent; a hire's draft goes with the hire instead.
    if (contract.status !== 'sent' && !(contract.supersedesId && contract.status === 'draft')) {
      throw new AppError(
        'CONFLICT',
        'Only a contract that is out for acceptance can be withdrawn.',
      );
    }
    await tx
      .update(employmentContracts)
      .set({ status: 'withdrawn', tokenHash: null, tokenExpiresAt: null, updatedBy: ctx.userId })
      .where(
        and(eq(employmentContracts.tenantId, ctx.tenantId), eq(employmentContracts.id, contractId)),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employment_contract',
      entityId: contractId,
      changes: { status: [contract.status, 'withdrawn'] },
    });
    return { id: contractId };
  });
}

/**
 * Decrypts one person's tax, bank and super numbers for someone allowed to see them. Every
 * reveal is written to the audit log before the values are returned.
 */
export async function revealPayrollDetails(
  ctx: TenantContext,
  employeeId: string,
): Promise<RevealedPayroll> {
  requirePermission(ctx, 'employees.view_sensitive');
  return withRls(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(employeePayrollDetails)
      .where(
        and(
          eq(employeePayrollDetails.tenantId, ctx.tenantId),
          eq(employeePayrollDetails.employeeId, employeeId),
        ),
      )
      .limit(1);
    if (!row) throw new AppError('NOT_FOUND', 'No payroll details have been submitted.');

    await audit(tx, ctx, {
      action: 'view_sensitive',
      entityType: 'employee_payroll_details',
      entityId: employeeId,
    });
    const read = (ciphertext: string | null, field: string) =>
      ciphertext ? decryptField(ciphertext, payrollBinding(ctx.tenantId, employeeId, field)) : null;
    return {
      taxFileNumber: read(row.taxFileNumberCiphertext, 'tfn'),
      bankBsb: read(row.bankBsbCiphertext, 'bsb'),
      bankAccount: read(row.bankAccountCiphertext, 'account'),
      superMemberNumber: read(row.superMemberCiphertext, 'super'),
    };
  });
}

/**
 * Reads the award's rates again for a contract and stores them beside it. The contract's own
 * terms and wording do not change: this only updates what the pay is compared with, so a rate
 * that was lawful when agreed is flagged if the award has since moved above it.
 */
export async function refreshAwardRates(
  ctx: TenantContext,
  contractId: string,
): Promise<{ minimumHourly: string | null; fetchedOn: string }> {
  requirePermission(ctx, 'employees.manage');
  const [contract] = await withRls(ctx, (tx) =>
    tx
      .select({
        id: employmentContracts.id,
        employmentType: employmentContracts.employmentType,
        awardCode: employmentContracts.awardCode,
        classificationRef: employmentContracts.classificationRef,
        startDate: employmentContracts.startDate,
      })
      .from(employmentContracts)
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.id, contractId),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .limit(1),
  );
  if (!contract) throw new AppError('NOT_FOUND', 'That contract was not found.');
  if (contract.employmentType === 'contractor' || !contract.awardCode) {
    throw new AppError('CONFLICT', 'No award is recorded on this contract.');
  }
  if (!contract.classificationRef) {
    throw new AppError(
      'CONFLICT',
      'This contract’s classification was typed in, not chosen from the pay database, so its rates cannot be looked up.',
    );
  }
  if (!isFairWorkConfigured()) {
    throw new AppError('CONFLICT', 'The Fair Work pay database is not connected to this system.');
  }
  const schedule = await getAwardRates(
    contract.awardCode,
    contract.classificationRef,
    contract.employmentType,
    contract.startDate,
  );
  if (!schedule) {
    throw new AppError(
      'CONFLICT',
      'The pay database has no current rate for this classification. It may have been renamed in the award.',
    );
  }
  return withRls(ctx, async (tx) => {
    await tx
      .update(employmentContracts)
      .set({ rateSchedule: schedule, updatedBy: ctx.userId })
      .where(
        and(
          eq(employmentContracts.tenantId, ctx.tenantId),
          eq(employmentContracts.id, contract.id),
        ),
      );
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'employment_contract',
      entityId: contract.id,
      context: { awardRatesRead: schedule.fetchedOn, minimumHourly: schedule.minimumHourly },
    });
    return { minimumHourly: schedule.minimumHourly, fetchedOn: schedule.fetchedOn };
  });
}
