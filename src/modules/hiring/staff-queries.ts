import 'server-only';

import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';

import { departments, employees, employmentContracts } from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { likePattern } from '@/lib/cursor';
import {
  regularTaxTreatment,
  stpPayeeStatus,
  type StpPayeeFacts,
  type StpPayeeStatus,
} from '@/modules/payroll/stp';

import { onePerPerson } from './pay-changes';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import type { EmployeeStpValues, StaffFilters } from './staff-schemas';
import type { DepartmentRow, StaffRow } from './types';

/** Departments in their set order, each with how many current people are in it. */
export async function listDepartments(ctx: TenantContext): Promise<DepartmentRow[]> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, async (tx) => {
    const rows = await tx
      .select({ id: departments.id, name: departments.name })
      .from(departments)
      .where(and(eq(departments.tenantId, ctx.tenantId), isNull(departments.deletedAt)))
      .orderBy(asc(departments.position), asc(departments.name));
    const members = await tx
      .select({ departmentId: employees.departmentId })
      .from(employees)
      .where(
        and(
          eq(employees.tenantId, ctx.tenantId),
          isNull(employees.deletedAt),
          inArray(employees.status, ['active', 'pending']),
        ),
      );
    const counts = new Map<string, number>();
    for (const { departmentId } of members) {
      if (departmentId) counts.set(departmentId, (counts.get(departmentId) ?? 0) + 1);
    }
    return rows.map((row) => ({ ...row, headcount: counts.get(row.id) ?? 0 }));
  });
}

/** How many people are in each status, ignoring the status filter itself. */
export type StaffCounts = Record<'active' | 'pending' | 'ended', number>;

/**
 * People on the staff list whose name, email or Employee ID matches what was typed: for the
 * command bar. Current staff come before people who have left.
 */
export async function searchStaffOptions(
  ctx: TenantContext,
  input: { q: string; limit?: number },
): Promise<{ value: string; label: string; status: string }[]> {
  requirePermission(ctx, 'employees.manage');
  const q = input.q.trim();
  if (!q) return [];
  const pattern = likePattern(q);
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: employees.id,
        firstName: employees.firstName,
        lastName: employees.lastName,
        preferredName: employees.preferredName,
        status: employees.status,
      })
      .from(employees)
      .where(
        and(
          eq(employees.tenantId, ctx.tenantId),
          isNull(employees.deletedAt),
          or(
            ilike(employees.firstName, pattern),
            ilike(employees.lastName, pattern),
            ilike(employees.preferredName, pattern),
            ilike(sql`${employees.firstName} || ' ' || ${employees.lastName}`, pattern),
            ilike(employees.email, pattern),
            /^\d{1,9}$/.test(q) ? eq(employees.employeeNumber, Number(q)) : undefined,
          ),
        ),
      )
      .orderBy(
        sql`case when ${employees.status} = 'ended' then 1 else 0 end`,
        asc(employees.firstName),
        asc(employees.lastName),
        asc(employees.id),
      )
      .limit(Math.min(input.limit ?? 20, 20)),
  );
  return rows.map((row) => ({
    value: row.id,
    label: `${row.preferredName || row.firstName} ${row.lastName}`.trim(),
    status: row.status,
  }));
}

export async function listStaff(
  ctx: TenantContext,
  filters: StaffFilters,
): Promise<{ rows: StaffRow[]; counts: StaffCounts }> {
  requirePermission(ctx, 'employees.manage');
  const where: (SQL | undefined)[] = [
    eq(employees.tenantId, ctx.tenantId),
    isNull(employees.deletedAt),
  ];
  if (filters.q) {
    const pattern = likePattern(filters.q);
    where.push(
      or(
        ilike(employees.firstName, pattern),
        ilike(employees.lastName, pattern),
        ilike(employees.preferredName, pattern),
        ilike(employees.email, pattern),
        // A search that is only digits is someone looking a person up by Employee ID.
        /^\d{1,9}$/.test(filters.q.trim())
          ? eq(employees.employeeNumber, Number(filters.q.trim()))
          : undefined,
      ),
    );
  }
  if (filters.department === 'none') where.push(isNull(employees.departmentId));
  else if (filters.department) where.push(eq(employees.departmentId, filters.department));

  const all = await withRls(ctx, (tx) =>
    tx
      .select({
        id: employees.id,
        employeeNumber: employees.employeeNumber,
        firstName: employees.firstName,
        lastName: employees.lastName,
        preferredName: employees.preferredName,
        email: employees.email,
        status: employees.status,
        departmentId: employees.departmentId,
        positionTitle: employmentContracts.positionTitle,
        employmentType: employmentContracts.employmentType,
        contractStatus: employmentContracts.status,
        startDate: employmentContracts.startDate,
        contractCreatedAt: employmentContracts.createdAt,
        acceptedAt: employmentContracts.acceptedAt,
      })
      .from(employees)
      .leftJoin(
        employmentContracts,
        and(
          eq(employmentContracts.tenantId, employees.tenantId),
          eq(employmentContracts.employeeId, employees.id),
          isNull(employmentContracts.deletedAt),
        ),
      )
      .where(and(...where))
      .orderBy(
        asc(employees.firstName),
        asc(employees.lastName),
        desc(employmentContracts.createdAt),
      ),
  );

  // One row per person, showing the contract in force today.
  const people = new Map<string, StaffRow>();
  for (const row of onePerPerson(all, zonedToday(ctx.tenant.timezone))) {
    people.set(row.id, {
      id: row.id,
      employeeNumber: row.employeeNumber,
      displayName: row.preferredName ?? `${row.firstName} ${row.lastName}`,
      email: row.email,
      status: row.status,
      departmentId: row.departmentId,
      positionTitle: row.positionTitle,
      employmentType: row.employmentType,
      contractStatus: row.contractStatus,
      startDate: row.startDate,
    });
  }

  const everyone = [...people.values()];
  const counts: StaffCounts = { active: 0, pending: 0, ended: 0 };
  for (const person of everyone) counts[person.status] += 1;

  const view = filters.view ?? 'current';
  const rows = everyone.filter((person) =>
    view === 'all' ? true : view === 'current' ? person.status !== 'ended' : person.status === view,
  );
  return { rows, counts };
}

export type EmployeeStpView = {
  /** Valid codes only: the table's check constraints allow nothing else. */
  values: Omit<EmployeeStpValues, 'id'>;
  status: StpPayeeStatus;
  /** The ATO code their TFN declaration gives; null when it gives none. */
  declaredTaxTreatment: string | null;
  canSeeTax: boolean;
};

type StpFactsRow = Omit<StpPayeeFacts, 'declaration'> & {
  id: string;
  addressLine2: string | null;
};

/** Everything STP needs to know about each person, read in one go (ADR-097, ADR-099). */
async function stpFacts(
  tx: Tx,
  ctx: TenantContext,
  employeeIds: string[],
  canSeeTax: boolean,
): Promise<Map<string, { row: StpFactsRow; declaration: StpPayeeFacts['declaration'] }>> {
  const result = new Map<string, { row: StpFactsRow; declaration: StpPayeeFacts['declaration'] }>();
  if (employeeIds.length === 0) return result;
  const today = zonedToday(ctx.tenant.timezone);
  const ids = sql.join(
    employeeIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const rows = (await tx.execute(sql`
    select e.id, e.first_name as "firstName", e.last_name as "lastName",
           e.date_of_birth::text as "dateOfBirth", e.address_line1 as "addressLine1",
           e.address_line2 as "addressLine2", e.address_suburb as "addressSuburb",
           e.address_state as "addressState", e.address_postcode as "addressPostcode",
           e.address_country as "addressCountry", e.employment_basis as "employmentBasis",
           e.income_type as "incomeType", e.income_country as "incomeCountry",
           e.tax_treatment_code as "taxTreatmentCode", e.ended_on::text as "endedOn",
           e.cessation_type as "cessationType",
           (select c.employment_type::text from employment_contracts c
            where c.tenant_id = e.tenant_id and c.employee_id = e.id and c.status = 'accepted'
              and c.deleted_at is null
            -- The one in force today, or the first when none has started (agreementOn).
            order by (c.start_date <= ${today}::date) desc,
              case when c.start_date <= ${today}::date then c.start_date end desc,
              c.start_date, c.accepted_at desc limit 1) as "contractEmploymentType",
           (select min(c.start_date)::text from employment_contracts c
            where c.tenant_id = e.tenant_id and c.employee_id = e.id and c.status = 'accepted'
              and c.deleted_at is null) as "commencementDate"
    from employees e
    where e.tenant_id = ${ctx.tenantId} and e.id in (${ids}) and e.deleted_at is null`)) as unknown as StpFactsRow[];
  const declarations = new Map<string, NonNullable<StpPayeeFacts['declaration']>>();
  if (canSeeTax) {
    const details = (await tx.execute(sql`
      select employee_id as "employeeId", tax_file_number_ciphertext is not null as "hasTfn",
             tax_resident as "taxResident", claims_tax_free_threshold as "claimsTaxFreeThreshold",
             has_study_loan as "hasStudyLoan"
      from employee_payroll_details
      where tenant_id = ${ctx.tenantId} and employee_id in (${ids})`)) as unknown as (NonNullable<
      StpPayeeFacts['declaration']
    > & { employeeId: string })[];
    for (const { employeeId, ...declaration } of details) declarations.set(employeeId, declaration);
  }
  for (const row of rows) {
    result.set(row.id, {
      row,
      declaration: canSeeTax
        ? (declarations.get(row.id) ?? {
            hasTfn: false,
            taxResident: null,
            claimsTaxFreeThreshold: null,
            hasStudyLoan: null,
          })
        : null,
    });
  }
  return result;
}

/** A person's Single Touch Payroll details and what is still missing (ADR-097). */
export async function getEmployeeStp(
  ctx: TenantContext,
  employeeId: string,
): Promise<EmployeeStpView | null> {
  requirePermission(ctx, 'employees.manage');
  const canSeeTax = hasPermission(ctx, 'employees.view_sensitive');
  return withRls(ctx, async (tx) => {
    const found = (await stpFacts(tx, ctx, [employeeId], canSeeTax)).get(employeeId);
    if (!found) return null;
    const { row, declaration } = found;
    return {
      values: {
        addressLine1: row.addressLine1,
        addressLine2: row.addressLine2,
        addressSuburb: row.addressSuburb,
        addressState: row.addressState,
        addressPostcode: row.addressPostcode,
        addressCountry: row.addressCountry,
        employmentBasis: row.employmentBasis,
        incomeType: row.incomeType,
        incomeCountry: row.incomeCountry,
        taxTreatmentCode: row.taxTreatmentCode,
      } as Omit<EmployeeStpValues, 'id'>,
      status: stpPayeeStatus({ ...row, declaration }),
      declaredTaxTreatment: declaration && regularTaxTreatment(declaration),
      canSeeTax,
    };
  });
}

/**
 * What STP still needs for each of these people, for the payroll report (ADR-099). Null when the
 * person looking may not read staff records (employees.manage, which RLS also requires).
 */
export async function listEmployeeStpStatus(
  ctx: TenantContext,
  employeeIds: string[],
): Promise<{ statuses: Map<string, StpPayeeStatus>; canSeeTax: boolean } | null> {
  if (!hasPermission(ctx, 'employees.manage')) return null;
  const canSeeTax = hasPermission(ctx, 'employees.view_sensitive');
  return withRls(ctx, async (tx) => {
    const facts = await stpFacts(tx, ctx, employeeIds, canSeeTax);
    const statuses = new Map<string, StpPayeeStatus>();
    for (const [id, { row, declaration }] of facts) {
      statuses.set(id, stpPayeeStatus({ ...row, declaration }));
    }
    return { statuses, canSeeTax };
  });
}
