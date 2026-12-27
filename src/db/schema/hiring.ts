import { sql } from 'drizzle-orm';
import {
  smallint,
  boolean,
  char,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { AwardRateSchedule } from '@/modules/hiring/award-rates';
import type { ContractDetails } from '@/modules/hiring/contract-fields';

import { roles, tenants } from './tenancy';

export const employmentType = pgEnum('employment_type', [
  'full_time',
  'part_time',
  'casual',
  'fixed_term',
  'contractor',
]);
export const employeeStatus = pgEnum('employee_status', ['pending', 'active', 'ended']);
export const contractStatus = pgEnum('contract_status', [
  'draft',
  'sent',
  'accepted',
  'declined',
  'withdrawn',
]);
export const payBasis = pgEnum('pay_basis', ['hourly', 'annual']);
/** Where the minimum the pay was checked against came from. */
export const rateSource = pgEnum('rate_source', ['fair_work', 'manual', 'none']);

/** A named group of employees: a department, division, site or whatever the workspace uses. */
export const departments = pgTable(
  'departments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    position: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [unique('departments_tenant_id_id_key').on(table.tenantId, table.id)],
);

/** A person the workspace has hired or offered work to. Separate from a login (membership). */
export const employees = pgTable(
  'employees',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /**
     * The Employee ID: given by the database when the person is hired, never reused and never
     * changed. It is how one employee is told from another, whatever happens to their name.
     */
    employeeNumber: integer()
      .notNull()
      .generatedAlwaysAsIdentity({ name: 'employees_employee_number_seq', startWith: 100001 }),
    /** Set once the person is given a login; nothing requires one. */
    userId: uuid(),
    /**
     * The role their login gets when they accept their offer (ADR-048). Null means no login is
     * created automatically; an admin can still give one from their profile.
     */
    loginRoleId: uuid(),
    firstName: text().notNull(),
    lastName: text().notNull(),
    email: text().notNull(),
    phone: text(),
    /** What they like to be called day to day; legal names stay in first/last. */
    preferredName: text(),
    dateOfBirth: date({ mode: 'string' }),
    address: text(),
    emergencyContactName: text(),
    emergencyContactRelationship: text(),
    emergencyContactPhone: text(),
    departmentId: uuid(),
    /**
     * The address in parts, as Single Touch Payroll reports it (ADR-097). `address` above stays
     * as the person typed it.
     */
    addressLine1: text(),
    addressLine2: text(),
    addressSuburb: text(),
    /** NSW, VIC, QLD, SA, WA, TAS, NT, ACT, or OTH outside Australia. */
    addressState: text(),
    addressPostcode: text(),
    addressCountry: char({ length: 2 }).notNull().default('AU'),
    /** F, P, C, L, V, D or N; null means it follows the contract's employment type. */
    employmentBasis: text(),
    /** SAW unless the person is a working holiday maker, closely held payee, and so on. */
    incomeType: text().notNull().default('SAW'),
    /** The country for income types that need one (working holiday makers, foreign income). */
    incomeCountry: char({ length: 2 }),
    /** A tax treatment code chosen by a person; null means it follows the TFN declaration. */
    taxTreatmentCode: text(),
    /** Why employment ended, for STP: V, I, D, R, F, C or T. */
    cessationType: text(),
    /** Leave for this person when it differs from the business's (ADR-098): a shift worker's 5 weeks, or long service leave in another state. */
    annualLeaveWeeks: smallint(),
    longServiceState: text(),
    /** Last day of employment, set when status becomes 'ended'. */
    endedOn: date({ mode: 'string' }),
    endReason: text(),
    status: employeeStatus().notNull().default('pending'),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('employees_tenant_id_id_key').on(table.tenantId, table.id),
    unique('employees_employee_number_key').on(table.employeeNumber),
    index('employees_tenant_status_idx')
      .on(table.tenantId, table.status)
      .where(sql`${table.deletedAt} is null`),
    index('employees_department_idx').on(table.tenantId, table.departmentId),
    foreignKey({
      columns: [table.tenantId, table.departmentId],
      foreignColumns: [departments.tenantId, departments.id],
      name: 'employees_tenant_department_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.loginRoleId],
      foreignColumns: [roles.tenantId, roles.id],
      name: 'employees_tenant_login_role_fk',
    }),
  ],
);

/** The terms offered to an employee. Frozen once sent: a change of terms is a new contract. */
export const employmentContracts = pgTable(
  'employment_contracts',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    employmentType: employmentType().notNull(),
    positionTitle: text().notNull(),
    startDate: date({ mode: 'string' }).notNull(),
    /** Required for fixed-term and contractor engagements. */
    endDate: date({ mode: 'string' }),
    hoursPerWeek: numeric({ precision: 5, scale: 2 }),
    payBasis: payBasis().notNull(),
    payRate: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    awardCode: text(),
    awardName: text(),
    classification: text(),
    /** The classification's identifier in the pay database the minimum was read from. */
    classificationRef: text(),
    minimumRate: numeric({ precision: 14, scale: 2 }),
    rateSource: rateSource().notNull().default('none'),
    /**
     * The award's published rates for this classification and kind of employment, as last read
     * from the pay database: minimum, penalty tables, allowances. Null when never looked up.
     */
    rateSchedule: jsonb().$type<AwardRateSchedule>(),
    /** Why a rate under the looked-up minimum is lawful (a junior or trainee rate, say). */
    belowMinimumReason: text(),
    contractorAbn: text(),
    probationMonths: integer(),
    /**
     * Set when this is a change to pay conditions (ADR-135): the agreement it takes over from on
     * `startDate`. Null for the contract someone was hired on.
     */
    supersedesId: uuid(),
    /** Why the conditions change, as the business recorded it. */
    changeReason: text(),
    /** The business's signature. A change needs this one and the person's before it can apply. */
    employerSignedAt: timestamp({ withTimezone: true }),
    employerSignedBy: uuid(),
    employerSignedName: text(),
    employerSignedIp: text(),
    /**
     * What the business filled in and chose for the wording (ADR-138): duties, work pattern,
     * optional clauses, terms of its own. Null for contracts made before that existed.
     */
    details: jsonb().$type<ContractDetails>(),
    /** The exact wording the person was shown, kept so later template edits can't change it. */
    body: text(),
    /** Statutory statements given with the contract: [{ key, title, url }]. */
    statements: jsonb().notNull().default([]),
    status: contractStatus().notNull().default('draft'),
    /** SHA-256 of the one-time link's secret; the secret itself is never stored. */
    tokenHash: text().unique(),
    tokenExpiresAt: timestamp({ withTimezone: true }),
    sentAt: timestamp({ withTimezone: true }),
    sentBy: uuid(),
    viewedAt: timestamp({ withTimezone: true }),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedName: text(),
    acceptedIp: text(),
    acceptedUserAgent: text(),
    declinedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index('employment_contracts_employee_idx').on(table.tenantId, table.employeeId),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'employment_contracts_tenant_employee_fk',
    }),
    unique('employment_contracts_tenant_employee_id_key').on(
      table.tenantId,
      table.employeeId,
      table.id,
    ),
    foreignKey({
      columns: [table.tenantId, table.employeeId, table.supersedesId],
      foreignColumns: [table.tenantId, table.employeeId, table.id],
      name: 'employment_contracts_supersedes_fk',
    }),
    // One change at a time waits for signatures.
    uniqueIndex('employment_contracts_one_open_change')
      .on(table.tenantId, table.employeeId)
      .where(
        sql`${table.supersedesId} is not null and ${table.status} in ('draft', 'sent') and ${table.deletedAt} is null`,
      ),
  ],
);

/**
 * Tax, bank and superannuation details the person enters themselves. The identifying numbers
 * are stored only as ciphertext (src/server/crypto.ts); the key never reaches the database.
 */
export const employeePayrollDetails = pgTable(
  'employee_payroll_details',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    taxFileNumberCiphertext: text(),
    taxResident: boolean(),
    claimsTaxFreeThreshold: boolean(),
    hasStudyLoan: boolean(),
    bankAccountName: text(),
    bankBsbCiphertext: text(),
    bankAccountCiphertext: text(),
    /** Last three digits, so a list can show which account without decrypting anything. */
    bankAccountLast3: text(),
    superFundName: text(),
    superFundUsi: text(),
    superMemberCiphertext: text(),
    submittedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('employee_payroll_details_employee_key').on(table.tenantId, table.employeeId),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'employee_payroll_details_tenant_employee_fk',
    }),
  ],
);
