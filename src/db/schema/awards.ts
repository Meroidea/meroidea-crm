import { sql } from 'drizzle-orm';
import {
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import type { AwardRateSchedule } from '@/modules/hiring/award-rates';

import { employmentContracts } from './hiring';
import { tenants } from './tenancy';

/**
 * Our copy of the Fair Work Commission's published pay data (ADR-140), so rates can be read when
 * its service is down. Public reference data, the same for every business: it has no tenant, and
 * only the server reads or writes it.
 */
export const awardData = pgTable(
  'award_data',
  {
    /** The award's code; blank for the list of awards itself. */
    awardCode: text().notNull(),
    /** awards, pay_rates, penalties, wage_allowances, expense_allowances, full_copy, part_copy or last_run. */
    kind: text().notNull(),
    /** For penalties, the Commission's pay rate id they belong to. Otherwise blank. */
    itemKey: text().notNull().default(''),
    rows: jsonb().$type<Record<string, unknown>[]>().notNull(),
    /** When this was last read from, or confirmed unchanged by, the Commission's service. */
    checkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.awardCode, table.kind, table.itemKey] })],
);

/**
 * The award rates that applied to someone from a day on (ADR-140). A row is added when the award
 * changes, when a birthday moves them to another junior or adult rate, or when an admin confirms
 * their award level. Rows are never changed, so an old pay period keeps the rates it had.
 */
export const employeeAwardRates = pgTable(
  'employee_award_rates',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    employeeId: uuid().notNull(),
    contractId: uuid().notNull(),
    awardCode: text().notNull(),
    awardName: text().notNull(),
    classificationRef: text().notNull(),
    classification: text().notNull(),
    schedule: jsonb().$type<AwardRateSchedule>().notNull(),
    effectiveFrom: date({ mode: 'string' }).notNull(),
    /** first_read, award_change, birthday or confirmed. */
    reason: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** The admin who confirmed the level; null when Meroidea added it. */
    createdBy: uuid(),
  },
  (table) => [
    index('employee_award_rates_contract_idx').on(
      table.tenantId,
      table.contractId,
      table.effectiveFrom,
    ),
    index('employee_award_rates_employee_idx').on(
      table.tenantId,
      table.employeeId,
      sql`${table.createdAt} desc`,
    ),
    // Through the person as well, so a row can't point at someone else's contract.
    foreignKey({
      columns: [table.tenantId, table.employeeId, table.contractId],
      foreignColumns: [
        employmentContracts.tenantId,
        employmentContracts.employeeId,
        employmentContracts.id,
      ],
      name: 'employee_award_rates_contract_fk',
    }),
  ],
);
