import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { toCents } from './money';
import {
  buildTpar,
  gstInPayment,
  tparDueDate,
  type TparPayeeDetails,
  type TparPayment,
  type TparRow,
} from './tpar';

export type TparPayee = TparPayeeDetails & {
  addressLine2: string | null;
  phone: string | null;
};

export type TparReport = {
  year: { start: string; end: string; label: string };
  dueDate: string;
  today: string;
  rows: (TparRow & { payee: TparPayee })[];
  unsorted: { name: string; grossCents: number; payments: number }[];
  payees: TparPayee[];
  totals: { grossCents: number; gstCents: number };
};

const cents = (value: string | null) => Number(toCents(value));

function yearOf(date: string) {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 7 ? year : year - 1;
  return {
    start: `${start}-07-01`,
    end: `${start + 1}-06-30`,
    label: `${start}–${String((start + 1) % 100).padStart(2, '0')}`,
  };
}

/**
 * What the taxable payments annual report would hold for a financial year (ADR-103): payments
 * made in it, by bill payment (the paid part of each bill, with its share of the bill's GST) and
 * by money out to a named payee, matched to payees by name.
 */
export async function tparReport(ctx: TenantContext, date: string): Promise<TparReport> {
  requirePermission(ctx, 'books.tax');
  const year = yearOf(date);
  return withRls(ctx, async (tx) => {
    const payees = (await tx.execute(sql`
      select id, name, abn, address_line1 as "addressLine1", address_line2 as "addressLine2",
             suburb, state, postcode, phone, reportable
      from tpar_payees where tenant_id = ${ctx.tenantId}
      order by lower(name)`)) as unknown as TparPayee[];
    const exclusions = (await tx.execute(sql`
      select source, source_id as "sourceId", reason from tpar_exclusions
      where tenant_id = ${ctx.tenantId}`)) as unknown as {
      source: 'bill' | 'entry';
      sourceId: string;
      reason: string;
    }[];
    const excluded = new Map(
      exclusions.map((row) => [`${row.source}:${row.sourceId}`, row.reason]),
    );
    const billPayments = (await tx.execute(sql`
      select b.id as "billId", b.supplier_name as "supplierName", p.date::text as date,
             a.amount::text as amount, b.total::text as total, b.tax_total::text as "taxTotal"
      from ledger_bill_payment_allocations a
      join ledger_bill_payments p on p.tenant_id = a.tenant_id and p.id = a.payment_id
      join ledger_bills b on b.tenant_id = a.tenant_id and b.id = a.bill_id
      where a.tenant_id = ${ctx.tenantId} and p.voided_at is null
        and p.date between ${year.start}::date and ${year.end}::date
      order by p.date`)) as unknown as {
      billId: string;
      supplierName: string;
      date: string;
      amount: string;
      total: string;
      taxTotal: string;
    }[];
    const moneyOut = (await tx.execute(sql`
      select e.id, e.contact_name as "contactName", e.date::text as date,
             coalesce(sum(l.credit) filter (where a.is_bank), 0)::text as gross,
             coalesce(sum(l.tax_amount) filter (where not a.is_bank), 0)::text as gst
      from ledger_entries e
      join ledger_lines l on l.tenant_id = e.tenant_id and l.entry_id = e.id
      join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where e.tenant_id = ${ctx.tenantId} and e.kind = 'money_out' and not e.payroll
        and e.reversed_by_entry_id is null and e.contact_name is not null
        and btrim(e.contact_name) <> ''
        and e.date between ${year.start}::date and ${year.end}::date
      group by e.id, e.contact_name, e.date
      order by e.date`)) as unknown as {
      id: string;
      contactName: string;
      date: string;
      gross: string;
      gst: string;
    }[];

    const payments: TparPayment[] = [
      ...billPayments.map((row) => ({
        source: 'bill' as const,
        sourceId: row.billId,
        date: row.date,
        payeeName: row.supplierName,
        grossCents: cents(row.amount),
        gstCents: gstInPayment(cents(row.amount), cents(row.total), cents(row.taxTotal)),
        excluded: excluded.get(`bill:${row.billId}`) ?? null,
      })),
      ...moneyOut.map((row) => ({
        source: 'entry' as const,
        sourceId: row.id,
        date: row.date,
        payeeName: row.contactName,
        grossCents: cents(row.gross),
        gstCents: cents(row.gst),
        excluded: excluded.get(`entry:${row.id}`) ?? null,
      })),
    ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const { rows, unsorted } = buildTpar(payments, payees);
    return {
      year,
      dueDate: tparDueDate(year.end),
      today: zonedToday(ctx.tenant.timezone),
      rows: rows as (TparRow & { payee: TparPayee })[],
      unsorted,
      payees,
      totals: rows.reduce(
        (sum, row) => ({
          grossCents: sum.grossCents + row.grossCents,
          gstCents: sum.gstCents + row.gstCents,
        }),
        { grossCents: 0, gstCents: 0 },
      ),
    };
  });
}
