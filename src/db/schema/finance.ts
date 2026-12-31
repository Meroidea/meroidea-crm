import { sql } from 'drizzle-orm';
import {
  uniqueIndex,
  primaryKey,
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
  uuid,
} from 'drizzle-orm/pg-core';

import type { PayslipLine } from '@/modules/payroll/lines';
import type { EmployerSnapshot } from '@/modules/settings/business';

import { ledgerAccounts } from './books';
import { employees } from './hiring';
import { rosters } from './roster';
import { tenants } from './tenancy';

export const invoiceStatus = pgEnum('invoice_status', ['draft', 'sent', 'paid', 'void']);
export const payslipStatus = pgEnum('payslip_status', ['draft', 'released']);

export const invoices = pgTable(
  'invoices',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** Counts up per workspace; shown as INV-0001. */
    number: integer().notNull(),
    status: invoiceStatus().notNull().default('draft'),
    customerName: text().notNull(),
    customerEmail: text(),
    customerAddress: text(),
    /** The seller's name, business number and address as printed on this invoice. */
    fromDetails: text(),
    issueDate: date({ mode: 'string' }).notNull(),
    dueDate: date({ mode: 'string' }).notNull(),
    notes: text(),
    /** Percent of tax added to the subtotal, such as 10.00 for GST. */
    taxRate: numeric({ precision: 5, scale: 2 }).notNull().default('0'),
    subtotal: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    taxTotal: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    currency: char({ length: 3 }).notNull(),
    sentAt: timestamp({ withTimezone: true }),
    sentTo: text(),
    paidAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('invoices_tenant_id_id_key').on(table.tenantId, table.id),
    unique('invoices_tenant_number_key').on(table.tenantId, table.number),
    index('invoices_status_idx').on(table.tenantId, table.status, table.dueDate),
  ],
);

export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    invoiceId: uuid().notNull(),
    description: text().notNull(),
    quantity: numeric({ precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric({ precision: 14, scale: 2 }).notNull(),
    lineTotal: numeric({ precision: 14, scale: 2 }).notNull(),
    position: integer().notNull().default(0),
  },
  (table) => [
    index('invoice_lines_invoice_idx').on(table.tenantId, table.invoiceId, table.position),
    foreignKey({
      columns: [table.tenantId, table.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
      name: 'invoice_lines_tenant_invoice_fk',
    }),
  ],
);

/** One person's pay for one authorised roster period. */
export const payslips = pgTable(
  'payslips',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    rosterId: uuid().notNull(),
    employeeId: uuid().notNull(),
    /** The employee's login, so they can read their own released payslip. */
    userId: uuid().notNull(),
    status: payslipStatus().notNull().default('draft'),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    paymentDate: date({ mode: 'string' }).notNull(),
    /** Printed as written: employer name, business number and address. */
    employerDetails: text(),
    employeeName: text().notNull(),
    /** The person's Employee ID, kept on the payslip; null on payslips made before it existed. */
    employeeNumber: integer(),
    positionTitle: text(),
    /** Worked time after breaks, in minutes, summed from the roster's shifts. */
    minutes: integer().notNull(),
    hourlyRate: numeric({ precision: 14, scale: 2 }).notNull(),
    gross: numeric({ precision: 14, scale: 2 }).notNull(),
    /** Entered by whoever runs payroll; the system does not calculate tax. */
    taxWithheld: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    /** Set when someone typed the tax: a recalculation then keeps it (ADR-097). */
    taxManual: boolean().notNull().default(false),
    /** Why the tax still has to be entered by hand. While set, the payslip cannot be released. */
    taxNote: text(),
    /** What someone should look over before releasing, in plain words. */
    reviewNotes: jsonb().$type<string[]>().notNull().default([]),
    /** Taken off before tax: salary sacrificed to super (S) and for other benefits (O). */
    salarySacrificeSuper: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    salarySacrificeOther: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    /** Taken off after tax: union fees, workplace giving, child support and others. */
    postTaxDeductions: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    net: numeric({ precision: 14, scale: 2 }).notNull(),
    superRate: numeric({ precision: 5, scale: 2 }).notNull(),
    superAmount: numeric({ precision: 14, scale: 2 }).notNull(),
    superFundName: text(),
    currency: char({ length: 3 }).notNull(),
    /** The employee's own count of payslips: 1 for their first. Null on older payslips. */
    number: integer(),
    /** The business as it described itself when the payslip was made. Null on older payslips. */
    employer: jsonb().$type<EmployerSnapshot>(),
    employmentType: text(),
    classification: text(),
    /** What the pay is made up of: hours at each rate, and allowances. Empty on older payslips. */
    lines: jsonb().$type<PayslipLine[]>().notNull().default([]),
    /** The shifts paid: [{ date, start, end, minutes }]. */
    shifts: jsonb().notNull().default([]),
    releasedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('payslips_tenant_id_id_key').on(table.tenantId, table.id),
    unique('payslips_roster_employee_key').on(table.tenantId, table.rosterId, table.employeeId),
    index('payslips_person_idx').on(table.tenantId, table.userId, table.periodStart),
    foreignKey({
      columns: [table.tenantId, table.rosterId],
      foreignColumns: [rosters.tenantId, rosters.id],
      name: 'payslips_tenant_roster_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'payslips_tenant_employee_fk',
    }),
  ],
);

/**
 * Money received from a customer (ADR-061). One payment can settle several invoices and one
 * invoice can be paid by several payments; the split is in `invoice_payment_allocations`.
 * Payments are voided, never deleted, so the books can reverse them.
 */
export const invoicePayments = pgTable(
  'invoice_payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    date: date({ mode: 'string' }).notNull(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    payerName: text(),
    reference: text(),
    /** The bank account it went into, when the books are on; otherwise their default. */
    accountId: uuid(),
    voidedAt: timestamp({ withTimezone: true }),
    voidedBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
  },
  (table) => [
    unique('invoice_payments_tenant_id_id_key').on(table.tenantId, table.id),
    index('invoice_payments_date_idx').on(table.tenantId, table.date),
    foreignKey({
      columns: [table.tenantId, table.accountId],
      foreignColumns: [ledgerAccounts.tenantId, ledgerAccounts.id],
      name: 'invoice_payments_account_fk',
    }),
  ],
);

export const invoicePaymentAllocations = pgTable(
  'invoice_payment_allocations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    paymentId: uuid().notNull(),
    invoiceId: uuid().notNull(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
  },
  (table) => [
    unique('invoice_payment_allocations_tenant_id_id_key').on(table.tenantId, table.id),
    unique('invoice_payment_allocations_pair_key').on(
      table.tenantId,
      table.paymentId,
      table.invoiceId,
    ),
    index('invoice_payment_allocations_invoice_idx').on(table.tenantId, table.invoiceId),
    foreignKey({
      columns: [table.tenantId, table.paymentId],
      foreignColumns: [invoicePayments.tenantId, invoicePayments.id],
      name: 'invoice_payment_allocations_payment_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
      name: 'invoice_payment_allocations_invoice_fk',
    }),
  ],
);

/** A credit against one invoice: reduces what is owed, with its GST, at the invoice's rate. */
export const invoiceCreditNotes = pgTable(
  'invoice_credit_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** Counts up per workspace; shown as CN-0001. */
    number: integer().notNull(),
    invoiceId: uuid().notNull(),
    date: date({ mode: 'string' }).notNull(),
    reason: text().notNull(),
    subtotal: numeric({ precision: 14, scale: 2 }).notNull(),
    taxTotal: numeric({ precision: 14, scale: 2 }).notNull(),
    total: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    voidedAt: timestamp({ withTimezone: true }),
    voidedBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
  },
  (table) => [
    unique('invoice_credit_notes_tenant_id_id_key').on(table.tenantId, table.id),
    unique('invoice_credit_notes_number_key').on(table.tenantId, table.number),
    index('invoice_credit_notes_invoice_idx').on(table.tenantId, table.invoiceId),
    foreignKey({
      columns: [table.tenantId, table.invoiceId],
      foreignColumns: [invoices.tenantId, invoices.id],
      name: 'invoice_credit_notes_invoice_fk',
    }),
  ],
);

/**
 * Leave (ADR-098): how this business accrues it. One row, made when first saved; until then the
 * National Employment Standards' 4 weeks and no long service state or loading apply.
 */
export const leaveSettings = pgTable(
  'leave_settings',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** 4 under the NES; 5 where an award gives shift workers a fifth week (per person below). */
    annualLeaveWeeks: smallint().notNull().default(4),
    /** Where the work is done, for long service leave: NSW, VIC, QLD, WA, SA, TAS, ACT, NT. */
    longServiceState: text(),
    /** Annual leave loading the award or agreement gives, such as 17.50; 0 where none applies. */
    leaveLoadingPercent: numeric({ precision: 5, scale: 2 }).notNull().default('0'),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [primaryKey({ columns: [table.tenantId], name: 'leave_settings_pkey' })],
);

/**
 * Every change to a person's leave balances, never edited: accrued and taken from released
 * payslips, opening balances and corrections typed with a reason. Hours are ten-thousandths of an
 * hour, so balances add up exactly.
 */
export const leaveTransactions = pgTable(
  'leave_transactions',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    /** annual · personal · long_service */
    leaveKind: text().notNull(),
    /** Ten-thousandths of an hour: positive accrues, negative is taken or paid out. */
    units: integer().notNull(),
    /** accrued · taken · paid_out · opening · adjusted */
    reason: text().notNull(),
    payslipId: uuid(),
    effectiveDate: date({ mode: 'string' }).notNull(),
    note: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
  },
  (table) => [
    unique('leave_transactions_tenant_id_id_key').on(table.tenantId, table.id),
    index('leave_transactions_employee_idx').on(
      table.tenantId,
      table.employeeId,
      table.effectiveDate,
    ),
    uniqueIndex('leave_transactions_payslip_key')
      .on(table.tenantId, table.payslipId, table.leaveKind, table.reason)
      .where(sql`payslip_id is not null`),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'leave_transactions_employee_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.payslipId],
      foreignColumns: [payslips.tenantId, payslips.id],
      name: 'leave_transactions_payslip_fk',
    }),
  ],
);

/**
 * Super paid to funds, for Payday Super tracking (ADR-100). Written only through the
 * app.super_* functions: a payment is never edited, only marked received or voided.
 */
export const superPayments = pgTable(
  'super_payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** The day the money left the business (to a clearing house or the fund). */
    sentOn: date({ mode: 'string' }).notNull(),
    /** The day the fund received it: the date the law looks at. Null until confirmed. */
    receivedOn: date({ mode: 'string' }),
    /** clearing_house · fund · other */
    method: text().notNull(),
    reference: text(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    note: text(),
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('super_payments_tenant_id_id_key').on(table.tenantId, table.id),
    index('super_payments_sent_idx').on(table.tenantId, table.sentOn),
  ],
);

/** Which payslips' super a payment covers, and how much of each. */
export const superPaymentItems = pgTable(
  'super_payment_items',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    paymentId: uuid().notNull(),
    payslipId: uuid().notNull(),
    amount: numeric({ precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('super_payment_items_tenant_id_id_key').on(table.tenantId, table.id),
    unique('super_payment_items_payment_payslip_key').on(
      table.tenantId,
      table.paymentId,
      table.payslipId,
    ),
    index('super_payment_items_payslip_idx').on(table.tenantId, table.payslipId),
    foreignKey({
      columns: [table.tenantId, table.paymentId],
      foreignColumns: [superPayments.tenantId, superPayments.id],
      name: 'super_payment_items_payment_fk',
    }),
    foreignKey({
      columns: [table.tenantId, table.payslipId],
      foreignColumns: [payslips.tenantId, payslips.id],
      name: 'super_payment_items_payslip_fk',
    }),
  ],
);

/** Payroll tax (ADR-102): the business's default state, where staff work unless told otherwise. */
export const payrollTaxSettings = pgTable(
  'payroll_tax_settings',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    /** NSW · VIC · QLD · WA · SA · TAS · ACT · NT */
    defaultState: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [primaryKey({ columns: [table.tenantId], name: 'payroll_tax_settings_pkey' })],
);

/** A state the business is registered for payroll tax in, and how it lodges there. */
export const payrollTaxRegistrations = pgTable(
  'payroll_tax_registrations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    state: text().notNull(),
    /** Monthly returns and an annual reconciliation, or the annual return only. */
    monthlyReturns: boolean().notNull().default(true),
    /** A concessional rate the revenue office has granted (regional employers). */
    concession: boolean().notNull().default(false),
    /** A group member's share of the group's annual deduction, replacing the usual share. */
    groupDeduction: numeric({ precision: 14, scale: 2 }),
    /** For a state without confirmed figures: the annual threshold and rate from its office. */
    enteredThreshold: numeric({ precision: 14, scale: 2 }),
    /** Percent, such as 4.0000. */
    enteredRate: numeric({ precision: 7, scale: 4 }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('payroll_tax_registrations_tenant_id_id_key').on(table.tenantId, table.id),
    unique('payroll_tax_registrations_state_key').on(table.tenantId, table.state),
  ],
);

/** Where a person works for payroll tax, when not the business's default state. */
export const payrollTaxPeople = pgTable(
  'payroll_tax_people',
  {
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    state: text().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid(),
  },
  (table) => [
    primaryKey({ columns: [table.tenantId, table.employeeId], name: 'payroll_tax_people_pkey' }),
    foreignKey({
      columns: [table.tenantId, table.employeeId],
      foreignColumns: [employees.tenantId, employees.id],
      name: 'payroll_tax_people_employee_fk',
    }),
  ],
);

/** A payroll tax return as lodged with a revenue office: the figures kept, voided never edited. */
export const payrollTaxReturns = pgTable(
  'payroll_tax_returns',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    state: text().notNull(),
    /** monthly · annual */
    kind: text().notNull(),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    /** Taxable wages from released payslips in the state. */
    payslipWages: numeric({ precision: 14, scale: 2 }).notNull(),
    /** Added by the person: fringe benefits, contractors, wages paid outside Meroidea (signed). */
    otherWages: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    australianWages: numeric({ precision: 14, scale: 2 }).notNull(),
    deduction: numeric({ precision: 14, scale: 2 }).notNull(),
    tax: numeric({ precision: 14, scale: 2 }).notNull(),
    currency: char({ length: 3 }).notNull(),
    lodgedOn: date({ mode: 'string' }).notNull(),
    reference: text(),
    note: text(),
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('payroll_tax_returns_tenant_id_id_key').on(table.tenantId, table.id),
    uniqueIndex('payroll_tax_returns_live_key')
      .on(table.tenantId, table.state, table.kind, table.periodStart)
      .where(sql`voided_at is null`),
  ],
);

/** A workers' compensation policy in one state (ADR-105), and what its wage definition counts. */
export const workersCompPolicies = pgTable(
  'workers_comp_policies',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    state: text().notNull(),
    insurer: text(),
    policyNumber: text(),
    /** The month the policy year starts in (7 for July). */
    periodStartMonth: smallint().notNull().default(7),
    /** The insurer's premium rate, percent of wages, for an estimate. */
    rate: numeric({ precision: 7, scale: 4 }),
    /** The parts of pay the insurer's wage definition includes (WAGE_PARTS keys). */
    includedParts: text().array().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('workers_comp_policies_tenant_id_id_key').on(table.tenantId, table.id),
    unique('workers_comp_policies_state_key').on(table.tenantId, table.state),
  ],
);

/** A wage declaration as made to the insurer: the figures kept, voided never edited. */
export const workersCompDeclarations = pgTable(
  'workers_comp_declarations',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    state: text().notNull(),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    /** Wages paid in the period by the definition, payslips and other wages together. */
    actualWages: numeric({ precision: 14, scale: 2 }).notNull(),
    /** Wages added by the person: contractors deemed workers, pay outside Meroidea (signed). */
    otherWages: numeric({ precision: 14, scale: 2 }).notNull().default('0'),
    /** The estimate for the coming policy year, as declared. */
    estimatedWages: numeric({ precision: 14, scale: 2 }).notNull(),
    breakdown: jsonb().notNull(),
    includedParts: text().array().notNull(),
    currency: char({ length: 3 }).notNull(),
    declaredOn: date({ mode: 'string' }).notNull(),
    reference: text(),
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid(),
    updatedBy: uuid(),
  },
  (table) => [
    unique('workers_comp_declarations_tenant_id_id_key').on(table.tenantId, table.id),
    uniqueIndex('workers_comp_declarations_live_key')
      .on(table.tenantId, table.state, table.periodStart)
      .where(sql`voided_at is null`),
  ],
);
