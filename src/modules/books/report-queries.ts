import 'server-only';

import { sql } from 'drizzle-orm';

import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { classifyItem, type GLabel, type GstBasis } from './bas';
import { taxItemsBetween } from './bas-queries';
import { formatCents, toCents } from './money';
import type { AccountType } from './packs';
import {
  ageDocuments,
  cashFlowStatement,
  type AgedDocument,
  type AgedReport,
  type CashAccount,
  type CashFlowStatement,
  type FlowLine,
} from './statements';

/**
 * The books' further reports (ADR-096): what is owed both ways by age, the statement of cash
 * flows, the general ledger, the GST detail behind the BAS, and payroll totals. All read under
 * RLS, so pay stays hidden from anyone who may not see it, and each says what it leaves out.
 */

// ---------------------------------------------------------------------------------------------
// Aged receivables and payables

export type AgedWithControl = AgedReport & {
  /** The receivables or payables account's balance on the day, for comparison. */
  controlBalance: string;
  /** Owed in the ledger but not on any document, or the reverse (e.g. opening balances). */
  difference: string;
};

async function controlBalance(ctx: TenantContext, key: string, asAt: string): Promise<bigint> {
  const [row] = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select coalesce(sum(case when a.type = 'asset' then l.debit - l.credit
                               else l.credit - l.debit end), 0)::text as balance
      from ledger_lines l
      join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where l.tenant_id = ${ctx.tenantId} and a.system_key = ${key} and l.date <= ${asAt}::date`),
  )) as unknown as { balance: string }[];
  return toCents(row?.balance);
}

export async function agedReceivables(
  ctx: TenantContext,
  asAt: string,
  by: 'due' | 'date',
): Promise<AgedWithControl> {
  requirePermission(ctx, 'books.view');
  const rows = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select invoice_id as id, 'INV-' || lpad(number::text, 4, '0') as reference,
             customer_name as contact, issue_date::text as date, due_date::text as "dueDate",
             total::text as total, settled::text as settled, balance::text as balance
      from app.books_aged_receivables(${asAt}::date)`),
  )) as unknown as AgedDocument[];
  const report = ageDocuments(rows, asAt, by);
  const control = await controlBalance(ctx, 'accounts_receivable', asAt);
  return {
    ...report,
    controlBalance: formatCents(control),
    difference: formatCents(control - toCents(report.total)),
  };
}

export async function agedPayables(
  ctx: TenantContext,
  asAt: string,
  by: 'due' | 'date',
): Promise<AgedWithControl> {
  requirePermission(ctx, 'books.view');
  const rows = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      with settled as (
        select b.id,
               coalesce((select sum(a.amount) from ledger_bill_payment_allocations a
                         join ledger_bill_payments p on p.tenant_id = a.tenant_id and p.id = a.payment_id
                         where a.tenant_id = b.tenant_id and a.bill_id = b.id
                           and p.voided_at is null and p.date <= ${asAt}::date), 0)
               + coalesce((select sum(c.total) from ledger_bill_credits c
                           where c.tenant_id = b.tenant_id and c.bill_id = b.id
                             and c.voided_at is null and c.date <= ${asAt}::date), 0) as amount
        from ledger_bills b
        where b.tenant_id = ${ctx.tenantId} and b.voided_at is null and b.date <= ${asAt}::date
      )
      select b.id, 'BILL-' || lpad(b.number::text, 4, '0')
               || coalesce(' (' || b.supplier_reference || ')', '') as reference,
             b.supplier_name as contact, b.date::text as date, b.due_date::text as "dueDate",
             b.total::text as total, s.amount::text as settled, (b.total - s.amount)::text as balance
      from ledger_bills b join settled s on s.id = b.id
      where b.tenant_id = ${ctx.tenantId} and b.total - s.amount <> 0
      order by b.due_date, b.number
      limit 5000`),
  )) as unknown as AgedDocument[];
  const report = ageDocuments(rows, asAt, by);
  const control = await controlBalance(ctx, 'accounts_payable', asAt);
  return {
    ...report,
    controlBalance: formatCents(control),
    difference: formatCents(control - toCents(report.total)),
  };
}

// ---------------------------------------------------------------------------------------------
// The statement of cash flows

export async function cashFlow(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<CashFlowStatement & { from: string; to: string }> {
  requirePermission(ctx, 'books.view');
  return withRls(ctx, async (tx) => {
    const accounts = (await tx.execute(sql`
      select id, code, name, type, subtype, is_bank as "isBank", system_key as "systemKey"
      from ledger_accounts where tenant_id = ${ctx.tenantId}`)) as unknown as CashAccount[];
    // Opening balance entries set where the period starts; they are not cash that moved in it.
    const lines = (await tx.execute(sql`
      select l.entry_id as "entryId", l.account_id as "accountId", l.debit::text as debit,
             l.credit::text as credit
      from ledger_lines l
      join ledger_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
      where l.tenant_id = ${ctx.tenantId} and l.date between ${from}::date and ${to}::date
        and e.kind <> 'opening_balance'`)) as unknown as FlowLine[];
    const [opening] = (await tx.execute(sql`
      select coalesce(sum(l.debit - l.credit), 0)::text as cash
      from ledger_lines l
      join ledger_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
      join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where l.tenant_id = ${ctx.tenantId} and a.is_bank
        and (l.date < ${from}::date
             or (e.kind = 'opening_balance' and l.date <= ${to}::date))`)) as unknown as {
      cash: string;
    }[];
    return {
      from,
      to,
      ...cashFlowStatement({ accounts, lines, openingCash: toCents(opening?.cash) }),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The general ledger: every account's transactions, with opening and closing balances

export type GeneralLedgerAccount = {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  opening: string;
  debits: string;
  credits: string;
  closing: string;
  rows: {
    entryId: string;
    number: number;
    date: string;
    description: string;
    reference: string | null;
    lineDescription: string | null;
    debit: string;
    credit: string;
    balance: string;
  }[];
};

const GL_LINE_LIMIT = 20_000;

/**
 * Balances run on each account's natural side (debits for assets and expenses). Income and
 * expenses start each financial year at nothing, as on the Profit and Loss; balance sheet
 * accounts carry forward.
 */
export async function generalLedger(
  ctx: TenantContext,
  from: string,
  to: string,
  yearStart: string,
): Promise<{
  accounts: GeneralLedgerAccount[];
  truncated: boolean;
  totalDebits: string;
  totalCredits: string;
}> {
  requirePermission(ctx, 'books.view');
  return withRls(ctx, async (tx) => {
    const openings = (await tx.execute(sql`
      select a.id as "accountId", a.code, a.name, a.type,
             coalesce(sum(l.debit) filter (where a.type in ('income', 'expense') and l.date >= ${yearStart}::date
                                             or a.type not in ('income', 'expense')), 0)::text as debit,
             coalesce(sum(l.credit) filter (where a.type in ('income', 'expense') and l.date >= ${yearStart}::date
                                              or a.type not in ('income', 'expense')), 0)::text as credit
      from ledger_accounts a
      left join ledger_lines l
        on l.tenant_id = a.tenant_id and l.account_id = a.id and l.date < ${from}::date
      where a.tenant_id = ${ctx.tenantId}
      group by a.id order by a.code`)) as unknown as {
      accountId: string;
      code: string;
      name: string;
      type: AccountType;
      debit: string;
      credit: string;
    }[];
    const lines = (await tx.execute(sql`
      select l.account_id as "accountId", e.id as "entryId", e.number, e.date::text as date,
             e.description, e.reference, l.description as "lineDescription",
             l.debit::text as debit, l.credit::text as credit
      from ledger_lines l
      join ledger_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
      where l.tenant_id = ${ctx.tenantId} and l.date between ${from}::date and ${to}::date
      order by l.date, e.number, l.position
      limit ${GL_LINE_LIMIT + 1}`)) as unknown as (GeneralLedgerAccount['rows'][number] & {
      accountId: string;
    })[];
    const truncated = lines.length > GL_LINE_LIMIT;
    const byAccount = new Map<string, typeof lines>();
    for (const line of lines.slice(0, GL_LINE_LIMIT)) {
      const list = byAccount.get(line.accountId);
      if (list) list.push(line);
      else byAccount.set(line.accountId, [line]);
    }
    let totalDebits = 0n;
    let totalCredits = 0n;
    const accounts: GeneralLedgerAccount[] = [];
    for (const account of openings) {
      const debitNormal = account.type === 'asset' || account.type === 'expense';
      const signed = (debit: string, credit: string) =>
        debitNormal ? toCents(debit) - toCents(credit) : toCents(credit) - toCents(debit);
      const opening = signed(account.debit, account.credit);
      const own = byAccount.get(account.accountId) ?? [];
      if (opening === 0n && own.length === 0) continue;
      let running = opening;
      let debits = 0n;
      let credits = 0n;
      const rows = own.map((source) => {
        const { entryId, number, date, description, reference, lineDescription, debit, credit } =
          source;
        const line = {
          entryId,
          number,
          date,
          description,
          reference,
          lineDescription,
          debit,
          credit,
        };
        running += signed(line.debit, line.credit);
        debits += toCents(line.debit);
        credits += toCents(line.credit);
        return { ...line, balance: formatCents(running) };
      });
      totalDebits += debits;
      totalCredits += credits;
      accounts.push({
        accountId: account.accountId,
        code: account.code,
        name: account.name,
        type: account.type,
        opening: formatCents(opening),
        debits: formatCents(debits),
        credits: formatCents(credits),
        closing: formatCents(running),
        rows,
      });
    }
    return {
      accounts,
      truncated,
      totalDebits: formatCents(totalDebits),
      totalCredits: formatCents(totalCredits),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// GST detail: every taxed transaction behind 1A and 1B, by tax code

export type GstDetailRow = {
  entryId: string;
  entryNumber: number;
  date: string;
  description: string;
  account: string;
  labels: GLabel[];
  gross: string;
  net: string;
  gst: string;
};

export type GstDetailGroup = {
  taxCode: string;
  side: 'sales' | 'purchases' | 'none';
  gross: string;
  net: string;
  gst: string;
  rows: GstDetailRow[];
};

export async function gstDetail(
  ctx: TenantContext,
  from: string,
  to: string,
  basis: GstBasis,
): Promise<{
  from: string;
  to: string;
  basis: GstBasis;
  groups: GstDetailGroup[];
  gstOnSales: string;
  gstOnPurchases: string;
  net: string;
  gstAccountMovement: string | null;
}> {
  requirePermission(ctx, 'books.view');
  const { items, gstAccountMovement } = await withRls(ctx, (tx) =>
    taxItemsBetween(tx, ctx, from, to, basis),
  );
  const groups = new Map<
    string,
    { side: GstDetailGroup['side']; gross: bigint; gst: bigint; rows: GstDetailRow[] }
  >();
  let sales = 0n;
  let purchases = 0n;
  for (const raw of items) {
    const item = classifyItem(raw);
    const key =
      item.side === 'none'
        ? item.taxCode
          ? `${item.taxCode} (not reported)`
          : 'No tax code'
        : `${item.taxCode}`;
    let group = groups.get(key);
    if (!group) {
      group = { side: item.side, gross: 0n, gst: 0n, rows: [] };
      groups.set(key, group);
    }
    group.gross += item.gross;
    group.gst += item.gst;
    if (item.side === 'sales') sales += item.gst;
    if (item.side === 'purchases') purchases += item.gst;
    group.rows.push({
      entryId: item.entryId,
      entryNumber: item.entryNumber,
      date: item.date,
      description: item.description,
      account: `${item.accountCode} ${item.accountName}`,
      labels: item.labels,
      gross: formatCents(item.gross),
      net: formatCents(item.gross - item.gst),
      gst: formatCents(item.gst),
    });
  }
  const order = { sales: 0, purchases: 1, none: 2 } as const;
  return {
    from,
    to,
    basis,
    groups: [...groups.entries()]
      .map(([taxCode, group]) => ({
        taxCode,
        side: group.side,
        gross: formatCents(group.gross),
        net: formatCents(group.gross - group.gst),
        gst: formatCents(group.gst),
        rows: group.rows,
      }))
      .sort((a, b) => order[a.side] - order[b.side] || a.taxCode.localeCompare(b.taxCode)),
    gstOnSales: formatCents(sales),
    gstOnPurchases: formatCents(purchases),
    net: formatCents(sales - purchases),
    gstAccountMovement: gstAccountMovement === null ? null : formatCents(gstAccountMovement),
  };
}

// ---------------------------------------------------------------------------------------------
// Payroll summary, from the pay runs in the books

export type PayrollSummaryRow = {
  employee: string;
  payslips: number;
  gross: string;
  withheld: string;
  superAmount: string;
  net: string;
};

/**
 * Gross wages, PAYG withheld, super and net pay from released payslips paid in the period. Only
 * for someone who may see pay: RLS hides payroll entries from everyone else.
 */
export async function payrollSummary(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<{ rows: PayrollSummaryRow[]; totals: Omit<PayrollSummaryRow, 'employee'> }> {
  requirePermission(ctx, 'books.view_payroll');
  const rows = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select coalesce(e.contact_name, 'Unnamed') as employee, count(distinct e.id)::int as payslips,
             coalesce(sum(l.debit - l.credit) filter (where a.system_key = 'wages_expense'), 0)::text as gross,
             coalesce(sum(l.credit - l.debit) filter (where a.system_key = 'payg_withholding'), 0)::text as withheld,
             coalesce(sum(l.debit - l.credit) filter (where a.system_key = 'super_expense'), 0)::text as "superAmount",
             coalesce(sum(l.credit - l.debit) filter (where a.system_key = 'wages_payable'), 0)::text as net
      from ledger_entries e
      join ledger_lines l on l.tenant_id = e.tenant_id and l.entry_id = e.id
      join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
      where e.tenant_id = ${ctx.tenantId} and e.payroll and e.source_type = 'payslip'
        and e.source_event = 'released' and e.date between ${from}::date and ${to}::date
      group by coalesce(e.contact_name, 'Unnamed')
      order by 1`),
  )) as unknown as PayrollSummaryRow[];
  const total = (key: 'gross' | 'withheld' | 'superAmount' | 'net') =>
    formatCents(rows.reduce((sum, row) => sum + toCents(row[key]), 0n));
  return {
    rows,
    totals: {
      payslips: rows.reduce((sum, row) => sum + row.payslips, 0),
      gross: total('gross'),
      withheld: total('withheld'),
      superAmount: total('superAmount'),
      net: total('net'),
    },
  };
}
