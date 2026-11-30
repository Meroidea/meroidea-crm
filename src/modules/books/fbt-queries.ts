import 'server-only';

import { sql } from 'drizzle-orm';

import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import {
  fbtDueDates,
  fbtReturn,
  fbtYearDates,
  ratesFor,
  type FbtCategory,
  type FbtReturn,
  type FbtYearRates,
} from './fbt';
import { toCents } from './money';

export type FbtBenefitRow = {
  id: string;
  recipient: string;
  category: FbtCategory;
  description: string | null;
  gstCreditable: boolean;
  inputs: Record<string, string | number | boolean>;
  employeeContribution: string;
  grossValue: string;
  taxableValue: string;
};

export type FbtYearReport = {
  year: number;
  dates: { start: string; end: string; days: number };
  due: { self: string; agent: string };
  rates: FbtYearRates | null;
  benefits: FbtBenefitRow[];
  result: FbtReturn | null;
  /** FBT instalments (6A less 6B) on activity statements lodged for periods in the year. */
  instalmentsCents: number;
  /** Names from released payslips, to choose a recipient from. */
  people: string[];
};

/** The FBT return worksheet for one FBT year (ADR-104). */
export async function fbtYearReport(ctx: TenantContext, year: number): Promise<FbtYearReport> {
  requirePermission(ctx, 'books.tax');
  const dates = fbtYearDates(year);
  const rates = ratesFor(year);
  return withRls(ctx, async (tx) => {
    const benefits = (await tx.execute(sql`
      select id, recipient, category, description, gst_creditable as "gstCreditable", inputs,
             employee_contribution::text as "employeeContribution",
             gross_value::text as "grossValue", taxable_value::text as "taxableValue"
      from fbt_benefits
      where tenant_id = ${ctx.tenantId} and fbt_year = ${year} and deleted_at is null
      order by lower(recipient), category, created_at`)) as unknown as FbtBenefitRow[];
    const [instalments] = (await tx.execute(sql`
      select coalesce(sum(coalesce((labels ->> '6A')::numeric, 0)
                          - coalesce((labels ->> '6B')::numeric, 0)), 0)::text as total
      from bas_returns
      where tenant_id = ${ctx.tenantId} and status = 'lodged' and voided_at is null
        and period_start >= ${dates.start}::date and period_end <= ${dates.end}::date`)) as unknown as {
      total: string;
    }[];
    // Payslips are only visible to whoever runs payroll; otherwise this is empty.
    const people = (await tx.execute(sql`
      select distinct employee_name as name from payslips
      where tenant_id = ${ctx.tenantId} and status = 'released'
        and payment_date between ${dates.start}::date and ${dates.end}::date
      order by employee_name`)) as unknown as { name: string }[];
    return {
      year,
      dates,
      due: fbtDueDates(year),
      rates,
      benefits,
      result: rates
        ? fbtReturn(
            benefits.map((benefit) => ({
              recipient: benefit.recipient,
              category: benefit.category,
              gstCreditable: benefit.gstCreditable,
              taxableCents: Number(toCents(benefit.taxableValue)),
            })),
            rates,
          )
        : null,
      instalmentsCents: Number(toCents(instalments?.total ?? '0')),
      people: people.map((row) => row.name),
    };
  });
}
