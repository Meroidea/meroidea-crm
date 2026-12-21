import 'server-only';

import { AGEING_BUCKETS, AGEING_LABELS } from '@/modules/books/statements';
import {
  balanceSheet,
  excludesPayroll,
  profitAndLoss,
  trialBalance,
} from '@/modules/books/queries';
import type { ReportSection as BooksSection } from '@/modules/books/queries';
import {
  agedPayables,
  agedReceivables,
  cashFlow,
  generalLedger,
  payrollSummary,
} from '@/modules/books/report-queries';
import { financialYearStart } from '@/modules/books/money';
import type { TenantContext } from '@/server/context';

import {
  centsOf,
  formatCentsText,
  type ReportBody,
  type ReportRow,
  type ReportSection,
} from '../document';
import type { ResolvedPeriod } from '../periods';
import type { GeneratorInput } from './types';

/**
 * Financial statements (ADR-060, ADR-096) as library documents. The figures come from the books'
 * own queries, unchanged; this only lays them out. Every account links to its transactions.
 */

export const PAYROLL_HIDDEN =
  'Wages, tax withheld and super are left out: you do not have permission to see pay. Every entry left out balances, so the report still adds up.';

function range(period: ResolvedPeriod): { from: string; to: string } {
  if (period.kind !== 'range') throw new Error('This report needs a period.');
  return period;
}

function asAt(period: ResolvedPeriod): string {
  if (period.kind !== 'as_at') throw new Error('This report needs a day.');
  return period.asAt;
}

const accountHref = (id: string, from: string | null, to: string) =>
  id ? `/books/accounts/${id}?${from ? `from=${from}&` : ''}to=${to}` : undefined;

/** One group of accounts (Revenue, Current assets, …) with its total. */
function accountSection(section: BooksSection, from: string | null, to: string): ReportSection {
  const rows: ReportRow[] = section.lines.map((line) => ({
    key: line.accountId || line.name,
    cells: [line.code ? `${line.code} ${line.name}` : line.name, line.amount],
    href: accountHref(line.accountId, from, to),
  }));
  if (rows.length > 0) {
    rows.push({
      key: `total:${section.key}`,
      cells: [`Total ${section.label.toLowerCase()}`, section.total],
      style: 'subtotal',
    });
  }
  return {
    id: section.key,
    title: section.label,
    columns: [
      { label: 'Account', kind: 'text' },
      { label: 'Amount', kind: 'money' },
    ],
    rows,
    compare: 1,
  };
}

const sum = (values: (string | null | undefined)[]) =>
  formatCentsText(values.reduce((total, value) => total + (centsOf(value ?? null) ?? 0n), 0n));

export async function profitAndLossReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const { from, to } = range(period);
  const report = await profitAndLoss(ctx, from, to);
  const groups = [...report.income, report.costOfSales, ...report.expenses];
  const income = sum(report.income.map((section) => section.total));
  const expenses = sum(report.expenses.map((section) => section.total));
  return {
    metrics: [
      { key: 'income', label: 'Total income', value: income, kind: 'money' },
      {
        key: 'cost_of_sales',
        label: 'Cost of sales',
        value: report.costOfSales.total,
        kind: 'money',
      },
      {
        key: 'gross_profit',
        label: 'Gross profit',
        value: report.grossProfit.amount,
        kind: 'money',
      },
      { key: 'expenses', label: 'Total expenses', value: expenses, kind: 'money' },
      { key: 'net_profit', label: 'Net profit', value: report.netProfit.amount, kind: 'money' },
    ],
    sections: [
      ...groups.map((section) => accountSection(section, from, to)),
      {
        id: 'profit',
        title: 'Profit',
        columns: [
          { label: 'Measure', kind: 'text' },
          { label: 'Amount', kind: 'money' },
        ],
        rows: [
          { key: 'gross', cells: ['Gross profit', report.grossProfit.amount], style: 'subtotal' },
          { key: 'net', cells: ['Net profit', report.netProfit.amount], style: 'total' },
        ],
        compare: 1,
      },
    ],
    notes: [
      'Accrual basis: income when invoiced and expenses when billed. Gross profit is revenue less cost of sales; net profit adds other income and takes off every expense.',
    ],
    warnings: excludesPayroll(ctx) ? [PAYROLL_HIDDEN] : [],
  };
}

export async function balanceSheetReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const day = asAt(period);
  const sheet = await balanceSheet(ctx, day);
  const totals: ReportSection = {
    id: 'totals',
    title: 'Totals',
    columns: [
      { label: 'Measure', kind: 'text' },
      { label: 'Amount', kind: 'money' },
    ],
    rows: [
      { key: 'assets', cells: ['Total assets', sheet.totalAssets], style: 'subtotal' },
      {
        key: 'liabilities',
        cells: ['Total liabilities', sheet.totalLiabilities],
        style: 'subtotal',
      },
      { key: 'net_assets', cells: ['Net assets', sheet.netAssets], style: 'total' },
      { key: 'equity', cells: ['Total equity', sheet.totalEquity], style: 'total' },
    ],
    compare: 1,
  };
  const equity = accountSection(sheet.equity, null, day);
  equity.rows = equity.rows.map((row) =>
    row.key === 'Current year earnings' ? { ...row, key: 'current_year_earnings' } : row,
  );
  return {
    metrics: [
      { key: 'assets', label: 'Total assets', value: sheet.totalAssets, kind: 'money' },
      {
        key: 'liabilities',
        label: 'Total liabilities',
        value: sheet.totalLiabilities,
        kind: 'money',
      },
      { key: 'net_assets', label: 'Net assets', value: sheet.netAssets, kind: 'money' },
      { key: 'equity', label: 'Total equity', value: sheet.totalEquity, kind: 'money' },
    ],
    sections: [
      ...sheet.assets.map((section) => ({
        ...accountSection(section, null, day),
        title: `Assets: ${section.label}`,
      })),
      ...sheet.liabilities.map((section) => ({
        ...accountSection(section, null, day),
        title: `Liabilities: ${section.label}`,
      })),
      equity,
      totals,
    ],
    notes: [
      'Equity shows this financial year’s profit so far as current year earnings; earlier years’ profit is in retained earnings, so the sheet balances without a year-end entry.',
    ],
    warnings: [
      ...(sheet.balanced
        ? []
        : [
            'Assets less liabilities do not equal equity. Please tell support: this should never happen.',
          ]),
      ...(excludesPayroll(ctx) ? [PAYROLL_HIDDEN] : []),
    ],
  };
}

const ACTIVITIES = [
  {
    key: 'operating',
    title: 'Cash flows from operating activities',
    total: 'Net cash from operating activities',
  },
  {
    key: 'investing',
    title: 'Cash flows from investing activities',
    total: 'Net cash from investing activities',
  },
  {
    key: 'financing',
    title: 'Cash flows from financing activities',
    total: 'Net cash from financing activities',
  },
] as const;

export async function cashFlowReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const { from, to } = range(period);
  const statement = await cashFlow(ctx, from, to);
  const money = [
    { label: 'Line', kind: 'text' as const },
    { label: 'Amount', kind: 'money' as const },
  ];
  return {
    metrics: [
      {
        key: 'operating',
        label: 'Net cash from operating',
        value: statement.operating,
        kind: 'money',
      },
      {
        key: 'investing',
        label: 'Net cash from investing',
        value: statement.investing,
        kind: 'money',
      },
      {
        key: 'financing',
        label: 'Net cash from financing',
        value: statement.financing,
        kind: 'money',
      },
      { key: 'net_change', label: 'Net change in cash', value: statement.netChange, kind: 'money' },
      { key: 'closing', label: 'Cash at the end', value: statement.closingCash, kind: 'money' },
    ],
    sections: [
      ...ACTIVITIES.map((activity): ReportSection => ({
        id: activity.key,
        title: activity.title,
        columns: money,
        rows: [
          ...statement.lines
            .filter((line) => line.activity === activity.key && line.amount !== '0.00')
            .map((line) => ({ key: line.line, cells: [line.label, line.amount] })),
          {
            key: `total:${activity.key}`,
            cells: [activity.total, statement[activity.key]],
            style: 'subtotal',
          },
        ],
        compare: 1,
      })),
      {
        id: 'cash',
        title: 'Cash held',
        columns: money,
        rows: [
          {
            key: 'net_change',
            cells: ['Net increase (decrease) in cash held', statement.netChange],
          },
          { key: 'opening', cells: ['Cash at the beginning of the period', statement.openingCash] },
          {
            key: 'closing',
            cells: ['Cash at the end of the period', statement.closingCash],
            style: 'total',
          },
        ],
        compare: 1,
      },
      {
        id: 'reconciliation',
        title: 'Reconciliation of net cash from operating activities to profit',
        columns: money,
        rows: [
          {
            key: 'profit',
            cells: ['Net profit for the period', statement.reconciliation.netProfit],
          },
          ...(statement.reconciliation.nonCashItems !== '0.00'
            ? [
                {
                  key: 'non_cash',
                  cells: [
                    'Depreciation and other non-cash items',
                    statement.reconciliation.nonCashItems,
                  ],
                },
              ]
            : []),
          ...statement.reconciliation.workingCapital.map((row) => ({
            key: row.accountId,
            // As published accounts word it: assets (increase) decrease, liabilities increase (decrease).
            cells: [
              `${row.type === 'asset' ? '(Increase) decrease' : 'Increase (decrease)'} in ${row.code} ${row.name}`,
              row.amount,
            ],
          })),
          {
            key: 'operating',
            cells: ['Net cash from operating activities', statement.reconciliation.operating],
            style: 'total' as const,
          },
        ],
        compare: 1,
      },
    ],
    notes: [
      'Direct method. Cash is every bank, cash and credit card account in the chart (a card owed shows as negative cash). Receipts and payments include GST; GST on assets bought or sold is an operating cash flow (AASB Interpretation 1031). Opening balance entries set the opening cash and are not shown as movements. An asset bought on a bill appears when the bill is paid, under payments to suppliers. Review classification with your accountant before using this in general purpose financial statements.',
    ],
    warnings: [
      ...(statement.balanced
        ? []
        : [
            'Opening cash plus the movements does not equal closing cash. Please tell support: this should never happen.',
          ]),
      ...(excludesPayroll(ctx) ? [PAYROLL_HIDDEN] : []),
    ],
  };
}

const TYPE_LABELS: Record<string, string> = {
  asset: 'Asset',
  liability: 'Liability',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expense',
};

export async function trialBalanceReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const day = asAt(period);
  const report = await trialBalance(ctx, day);
  return {
    metrics: [
      { key: 'debits', label: 'Total debits', value: report.totalDebit, kind: 'money' },
      { key: 'credits', label: 'Total credits', value: report.totalCredit, kind: 'money' },
      {
        key: 'accounts',
        label: 'Accounts with a balance',
        value: report.rows.length,
        kind: 'number',
      },
    ],
    sections: [
      {
        id: 'accounts',
        columns: [
          { label: 'Account', kind: 'text' },
          { label: 'Type', kind: 'text' },
          { label: 'Debit', kind: 'money' },
          { label: 'Credit', kind: 'money' },
        ],
        rows: [
          ...report.rows.map((row) => ({
            key: row.accountId ?? row.code,
            cells: [
              `${row.code} ${row.name}`,
              TYPE_LABELS[row.type] ?? row.type,
              row.debit,
              row.credit,
            ],
            href: row.accountId ? accountHref(row.accountId, null, day) : undefined,
          })),
          {
            key: 'total',
            cells: ['Total', null, report.totalDebit, report.totalCredit],
            style: 'total' as const,
          },
        ],
        empty: 'No account has a balance on this day.',
        compare: 2,
      },
    ],
    notes: [
      'Income and expenses count from the start of the financial year; earlier years’ profit sits in retained earnings, as it would after a year-end close.',
    ],
    warnings: [
      ...(report.totalDebit === report.totalCredit
        ? []
        : ['Debits and credits do not agree. Please tell support: this should never happen.']),
      ...(excludesPayroll(ctx) ? [PAYROLL_HIDDEN] : []),
    ],
  };
}

export async function generalLedgerReport(
  ctx: TenantContext,
  { period, fyStartMonth }: GeneratorInput,
): Promise<ReportBody> {
  const { from, to } = range(period);
  const ledger = await generalLedger(ctx, from, to, financialYearStart(from, fyStartMonth));
  const columns = [
    { label: 'Date', kind: 'date' as const },
    { label: 'Entry', kind: 'text' as const },
    { label: 'Description', kind: 'text' as const },
    { label: 'Debit', kind: 'money' as const },
    { label: 'Credit', kind: 'money' as const },
    { label: 'Balance', kind: 'money' as const },
  ];
  return {
    metrics: [
      { key: 'accounts', label: 'Accounts', value: ledger.accounts.length, kind: 'number' },
      { key: 'debits', label: 'Total debits', value: ledger.totalDebits, kind: 'money' },
      { key: 'credits', label: 'Total credits', value: ledger.totalCredits, kind: 'money' },
    ],
    sections: [
      {
        id: 'summary',
        title: 'Accounts',
        columns: [
          { label: 'Account', kind: 'text' },
          { label: 'Opening', kind: 'money' },
          { label: 'Debits', kind: 'money' },
          { label: 'Credits', kind: 'money' },
          { label: 'Closing', kind: 'money' },
        ],
        rows: ledger.accounts.map((account) => ({
          key: account.accountId,
          cells: [
            `${account.code} ${account.name}`,
            account.opening,
            account.debits,
            account.credits,
            account.closing,
          ],
          href: accountHref(account.accountId, from, to),
        })),
        empty: 'No account moved or held a balance in this period.',
        compare: 4,
      },
      ...ledger.accounts.map((account): ReportSection => ({
        id: `account:${account.accountId}`,
        title: `${account.code} ${account.name}`,
        columns,
        rows: [
          {
            key: 'opening',
            cells: [from, null, 'Opening balance', null, null, account.opening],
            style: 'subtotal',
          },
          ...account.rows.map((row) => ({
            key: `${row.entryId}:${row.number}`,
            cells: [
              row.date,
              `#${row.number}`,
              [row.lineDescription ?? row.description, row.reference].filter(Boolean).join(' · '),
              row.debit === '0.00' ? null : row.debit,
              row.credit === '0.00' ? null : row.credit,
              row.balance,
            ],
            href: `/books/entries/${row.entryId}`,
          })),
          {
            key: 'closing',
            cells: [to, null, 'Closing balance', account.debits, account.credits, account.closing],
            style: 'total',
          },
        ],
      })),
    ],
    notes: [
      'Balances run on each account’s natural side: debits for assets and expenses, credits for liabilities, equity and income. Income and expense accounts start each financial year at nothing; earlier years’ profit is in retained earnings, as on the Balance Sheet.',
    ],
    warnings: excludesPayroll(ctx) ? [PAYROLL_HIDDEN] : [],
    truncated: ledger.truncated,
  };
}

export async function agedReport(
  ctx: TenantContext,
  { period, options }: GeneratorInput,
  kind: 'receivables' | 'payables',
): Promise<ReportBody> {
  const day = asAt(period);
  const by = options.by ?? 'due';
  const report =
    kind === 'receivables' ? await agedReceivables(ctx, day, by) : await agedPayables(ctx, day, by);
  const overdue = formatCentsText(
    (centsOf(report.total) ?? 0n) - (centsOf(report.totals.current) ?? 0n),
  );
  const rows: ReportRow[] = [];
  for (const contact of report.contacts) {
    rows.push({
      key: `contact:${contact.contact}`,
      cells: [
        contact.contact,
        ...AGEING_BUCKETS.map((bucket) => contact.buckets[bucket]),
        contact.total,
      ],
      style: 'subtotal',
    });
    for (const document of contact.documents) {
      rows.push({
        key: `document:${document.id}`,
        cells: [
          `${document.reference} · due ${document.dueDate}`,
          ...AGEING_BUCKETS.map((bucket) => (bucket === document.bucket ? document.balance : null)),
          document.balance,
        ],
        indent: true,
        href: kind === 'receivables' ? `/invoices/${document.id}` : `/books/bills/${document.id}`,
      });
    }
  }
  rows.push({
    key: 'total',
    cells: ['Total', ...AGEING_BUCKETS.map((bucket) => report.totals[bucket]), report.total],
    style: 'total',
  });
  const who = kind === 'receivables' ? 'Customer' : 'Supplier';
  const differs = report.difference !== '0.00';
  return {
    metrics: [
      {
        key: 'total',
        label: kind === 'receivables' ? 'Total owed to you' : 'Total you owe',
        value: report.total,
        kind: 'money',
      },
      {
        key: 'overdue',
        label: by === 'due' ? 'Overdue' : 'Older than 30 days',
        value: overdue,
        kind: 'money',
      },
      { key: 'over_90', label: AGEING_LABELS.over_90, value: report.totals.over_90, kind: 'money' },
      {
        key: 'control',
        label: 'Control account balance',
        value: report.controlBalance,
        kind: 'money',
      },
    ],
    sections: [
      {
        id: 'aged',
        columns: [
          { label: who, kind: 'text' },
          ...AGEING_BUCKETS.map((bucket) => ({
            label: AGEING_LABELS[bucket],
            kind: 'money' as const,
          })),
          { label: 'Total', kind: 'money' },
        ],
        rows: report.contacts.length === 0 ? [] : rows,
        empty: 'Nothing owed on this day.',
        compare: AGEING_BUCKETS.length + 1,
      },
    ],
    notes: [
      `By ${by === 'due' ? 'due date: current is not yet due' : 'document date: current is up to 30 days old'}. Payments and credits dated after this day are not taken off; voided ones never are. ${kind === 'receivables' ? 'Draft and void invoices are left out.' : 'Void bills are left out.'}`,
      'The control account is the figure in the Balance Sheet.',
    ],
    warnings: differs
      ? [
          `The documents differ from the control account by ${report.difference}. This usually means amounts owed were entered as opening balances or journals rather than as ${kind === 'receivables' ? 'invoices' : 'bills'}, or documents dated before the books began.`,
        ]
      : [],
  };
}

export async function payrollSummaryReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const { from, to } = range(period);
  const summary = await payrollSummary(ctx, from, to);
  return {
    metrics: [
      { key: 'gross', label: 'Gross wages', value: summary.totals.gross, kind: 'money' },
      { key: 'withheld', label: 'PAYG withheld', value: summary.totals.withheld, kind: 'money' },
      { key: 'super', label: 'Super', value: summary.totals.superAmount, kind: 'money' },
      { key: 'net', label: 'Net pay', value: summary.totals.net, kind: 'money' },
      { key: 'payslips', label: 'Payslips', value: summary.totals.payslips, kind: 'number' },
    ],
    sections: [
      {
        id: 'employees',
        columns: [
          { label: 'Employee', kind: 'text' },
          { label: 'Payslips', kind: 'number' },
          { label: 'Gross', kind: 'money' },
          { label: 'PAYG withheld', kind: 'money' },
          { label: 'Super', kind: 'money' },
          { label: 'Net pay', kind: 'money' },
        ],
        rows:
          summary.rows.length === 0
            ? []
            : [
                ...summary.rows.map((row) => ({
                  key: row.employee,
                  cells: [
                    row.employee,
                    row.payslips,
                    row.gross,
                    row.withheld,
                    row.superAmount,
                    row.net,
                  ],
                })),
                {
                  key: 'total',
                  cells: [
                    'Total',
                    summary.totals.payslips,
                    summary.totals.gross,
                    summary.totals.withheld,
                    summary.totals.superAmount,
                    summary.totals.net,
                  ],
                  style: 'total' as const,
                },
              ],
        empty: 'No payslips were paid in this period.',
        compare: 2,
      },
    ],
    notes: [
      'From payslips released in Meroidea, by payment date, as they are posted to the books. Wages paid outside Meroidea payroll are not included. Leave balances and leave liability are under Payroll, Leave; year-to-date amounts by STP category are under Payroll, Single Touch Payroll.',
    ],
    warnings: [],
  };
}
