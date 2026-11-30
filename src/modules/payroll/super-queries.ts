import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import {
  businessDaysLate,
  contributionState,
  superDueDate,
  type ContributionState,
  type DueRule,
} from './payday-super';
import { toCents } from './stp-report';

export type SuperContribution = {
  payslipId: string;
  employeeId: string;
  employeeName: string;
  paymentDate: string;
  superGuaranteeCents: number;
  salarySacrificeCents: number;
  owedCents: number;
  paidCents: number;
  outstandingCents: number;
  due: string;
  rule: DueRule;
  state: ContributionState;
  lastReceived: string | null;
  /** Business days after the due date the last of it arrived, when paid late. */
  daysLate: number;
};

export type SuperPaymentRow = {
  id: string;
  sentOn: string;
  receivedOn: string | null;
  method: 'clearing_house' | 'fund' | 'other';
  reference: string | null;
  amountCents: number;
  payslips: number;
  voidedAt: Date | null;
  voidReason: string | null;
  /** Null when the person may not see payroll in the books. */
  inBooks: boolean | null;
};

export type SuperOverview = {
  today: string;
  contributions: SuperContribution[];
  totals: { outstandingCents: number; overdueCents: number; dueSoonCents: number };
  counts: { overdue: number; awaitingReceipt: number; paidLate: number };
  payments: SuperPaymentRow[];
};

/**
 * Each released payslip's super with what it owes, when it is due and where it is up to
 * (ADR-100); and the payments recorded. `view` "open" lists everything still owed or awaiting the
 * fund, whatever its date; "period" lists every payday between two dates.
 */
export async function superOverview(
  ctx: TenantContext,
  options: { view: 'open' } | { view: 'period'; from: string; to: string },
): Promise<SuperOverview> {
  requirePermission(ctx, 'payroll.manage');
  const today = zonedToday(ctx.tenant.timezone);
  const canSeeBooks = hasPermission(ctx, 'books.view_payroll');
  return withRls(ctx, async (tx) => {
    const window =
      options.view === 'period'
        ? sql`and p.payment_date between ${options.from}::date and ${options.to}::date`
        : sql``;
    const rows = (await tx.execute(sql`
      with owed as (
        select p.id, p.employee_id, p.employee_name, p.payment_date,
               p.super_amount, p.salary_sacrifice_super,
               -- A new employee's first contribution: their first payslip, covering the day
               -- they started. Someone brought over from another payroll system started before
               -- it, so their first payslip here keeps the 7-day rule. Contracts are read under
               -- RLS: where they cannot be seen, the shorter rule applies.
               (p.id = (select f.id from payslips f
                        where f.tenant_id = p.tenant_id and f.employee_id = p.employee_id
                          and f.status = 'released'
                        order by f.payment_date, f.created_at, f.id limit 1)
                and exists (select 1 from employment_contracts c
                            where c.tenant_id = p.tenant_id and c.employee_id = p.employee_id
                              and c.status = 'accepted' and c.deleted_at is null
                            group by c.employee_id
                            having min(c.start_date) between p.period_start and p.period_end))
                 as first,
               coalesce((select jsonb_agg(jsonb_build_object(
                           'cents', (i.amount * 100)::bigint, 'receivedOn', s.received_on::text))
                         from super_payment_items i
                         join super_payments s on s.tenant_id = i.tenant_id and s.id = i.payment_id
                         where i.tenant_id = p.tenant_id and i.payslip_id = p.id
                           and s.voided_at is null), '[]'::jsonb) as payments
        from payslips p
        where p.tenant_id = ${ctx.tenantId} and p.status = 'released'
          and p.super_amount + p.salary_sacrifice_super > 0 ${window}
      )
      select id as "payslipId", employee_id as "employeeId", employee_name as "employeeName",
             payment_date::text as "paymentDate", super_amount::text as "superAmount",
             salary_sacrifice_super::text as "sacrifice", first, payments
      from owed order by payment_date, employee_name`)) as unknown as {
      payslipId: string;
      employeeId: string;
      employeeName: string;
      paymentDate: string;
      superAmount: string;
      sacrifice: string;
      first: boolean;
      payments: { cents: number; receivedOn: string | null }[];
    }[];

    const contributions: SuperContribution[] = [];
    for (const row of rows) {
      const superGuaranteeCents = toCents(row.superAmount);
      const salarySacrificeCents = toCents(row.sacrifice);
      const owedCents = superGuaranteeCents + salarySacrificeCents;
      const payments = row.payments.map((payment) => ({
        cents: Number(payment.cents),
        receivedOn: payment.receivedOn,
      }));
      const { due, rule } = superDueDate(row.paymentDate, row.first);
      const status = contributionState({ owedCents, payments, due, today });
      if (
        options.view === 'open' &&
        status.state !== 'due' &&
        status.state !== 'overdue' &&
        status.state !== 'part_paid' &&
        status.state !== 'part_paid_overdue' &&
        status.state !== 'awaiting_receipt'
      ) {
        continue;
      }
      contributions.push({
        payslipId: row.payslipId,
        employeeId: row.employeeId,
        employeeName: row.employeeName,
        paymentDate: row.paymentDate,
        superGuaranteeCents,
        salarySacrificeCents,
        owedCents,
        paidCents: payments.reduce((total, payment) => total + payment.cents, 0),
        outstandingCents: status.outstandingCents,
        due,
        rule,
        state: status.state,
        lastReceived: status.lastReceived,
        daysLate:
          status.state === 'paid_late' && status.lastReceived
            ? businessDaysLate(due, status.lastReceived)
            : 0,
      });
    }

    const soon = new Date(`${today}T00:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 7);
    const soonIso = soon.toISOString().slice(0, 10);
    const totals = { outstandingCents: 0, overdueCents: 0, dueSoonCents: 0 };
    const counts = { overdue: 0, awaitingReceipt: 0, paidLate: 0 };
    for (const item of contributions) {
      totals.outstandingCents += item.outstandingCents;
      if (item.due < today) totals.overdueCents += item.outstandingCents;
      else if (item.due <= soonIso) totals.dueSoonCents += item.outstandingCents;
      if (item.state === 'overdue' || item.state === 'part_paid_overdue') counts.overdue += 1;
      if (item.state === 'awaiting_receipt') counts.awaitingReceipt += 1;
      if (item.state === 'paid_late') counts.paidLate += 1;
    }

    const payments = (await tx.execute(sql`
      select s.id, s.sent_on::text as "sentOn", s.received_on::text as "receivedOn", s.method,
             s.reference, (s.amount * 100)::bigint as "amountCents", s.voided_at as "voidedAt",
             s.void_reason as "voidReason",
             (select count(*)::int from super_payment_items i
              where i.tenant_id = s.tenant_id and i.payment_id = s.id) as payslips,
             ${
               canSeeBooks
                 ? sql`exists (select 1 from ledger_entries e
                         where e.tenant_id = s.tenant_id and e.source_type = 'super_payment'
                           and e.source_id = s.id and e.source_event = 'paid')`
                 : sql`null::boolean`
             } as "inBooks"
      from super_payments s
      where s.tenant_id = ${ctx.tenantId}
      order by s.sent_on desc, s.created_at desc
      limit 50`)) as unknown as (Omit<SuperPaymentRow, 'amountCents'> & {
      amountCents: string | number;
    })[];

    return {
      today,
      contributions,
      totals,
      counts,
      payments: payments.map((payment) => ({
        ...payment,
        amountCents: Number(payment.amountCents),
      })),
    };
  });
}
