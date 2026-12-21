import type { FeatureKey } from '@/lib/features';
import type { PermissionKey } from '@/lib/permissions/catalog';

/**
 * The reports library (ADR-120): every report the business can run, grouped as Insight →
 * Reports shows them. Opening the library needs `reports.library` (Admin and Manager by
 * default); each report also needs its own sub-modules and the permissions for the data it
 * reads, so a report never shows what the person could not see elsewhere (pay above all).
 *
 * Pure, so the library page, the command bar and the server read one list.
 */

export const REPORT_CATEGORIES = [
  {
    key: 'financial',
    label: 'Financial',
    description: 'Statements from the books, and what is owed both ways.',
  },
  {
    key: 'people',
    label: 'Human resources',
    description: 'Pay, hours worked and training.',
  },
  {
    key: 'inventory',
    label: 'Inventory',
    description: 'Stock on hand, what moved, and what it is worth.',
  },
  {
    key: 'compliance',
    label: 'Compliance',
    description: 'Tax reporting worked out from the books.',
  },
  {
    key: 'sales',
    label: 'Sales',
    description: 'How enquiries and deals are worked and won.',
  },
] as const;

export type ReportCategoryKey = (typeof REPORT_CATEGORIES)[number]['key'];

/**
 * What a person chooses before generating a report:
 * - `range`: a period, from one day to another;
 * - `as_at`: a single day (a balance sheet, what is owed);
 * - `tax_year`: an Australian financial year, 1 July to 30 June;
 * - `fbt_year`: an FBT year, 1 April to 31 March;
 * - `snapshot`: things as they stand now.
 */
export type PeriodKind = 'range' | 'as_at' | 'tax_year' | 'fbt_year' | 'snapshot';

export type ReportOption = {
  key: 'by' | 'basis';
  label: string;
  choices: readonly { value: string; label: string }[];
};

export type ReportDefinition = {
  key: string;
  title: string;
  description: string;
  category: ReportCategoryKey;
  period: PeriodKind;
  /** Sub-modules the report reads from; all must be switched on. */
  features: readonly FeatureKey[];
  /** Permissions for the data it reads, besides `reports.library`; all are needed. */
  permissions: readonly PermissionKey[];
  options?: readonly ReportOption[];
  /** Reads the books, which must have been set up. */
  books?: boolean;
};

const AGE_BY: ReportOption = {
  key: 'by',
  label: 'Age by',
  choices: [
    { value: 'due', label: 'Due date' },
    { value: 'date', label: 'Document date' },
  ],
};

export const REPORTS: readonly ReportDefinition[] = [
  {
    key: 'profit-and-loss',
    title: 'Profit and Loss',
    description: 'Income, cost of sales and expenses, and the profit left, for any period.',
    category: 'financial',
    period: 'range',
    features: ['books'],
    permissions: ['books.view'],
    books: true,
  },
  {
    key: 'balance-sheet',
    title: 'Balance Sheet',
    description: 'What the business owns and owes on a day, and the owner’s equity.',
    category: 'financial',
    period: 'as_at',
    features: ['books'],
    permissions: ['books.view'],
    books: true,
  },
  {
    key: 'cash-flow',
    title: 'Statement of Cash Flows',
    description: 'Cash in and out by operating, investing and financing, reconciled to profit.',
    category: 'financial',
    period: 'range',
    features: ['books'],
    permissions: ['books.view'],
    books: true,
  },
  {
    key: 'trial-balance',
    title: 'Trial Balance',
    description: 'Every account’s debit or credit balance on a day. The totals always agree.',
    category: 'financial',
    period: 'as_at',
    features: ['books'],
    permissions: ['books.view'],
    books: true,
  },
  {
    key: 'general-ledger',
    title: 'General Ledger',
    description: 'Every transaction in every account, with opening and closing balances.',
    category: 'financial',
    period: 'range',
    features: ['books'],
    permissions: ['books.view'],
    books: true,
  },
  {
    key: 'aged-receivables',
    title: 'Aged Receivables',
    description: 'What each customer owes, by how long it is overdue.',
    category: 'financial',
    period: 'as_at',
    features: ['books'],
    permissions: ['books.view'],
    options: [AGE_BY],
    books: true,
  },
  {
    key: 'aged-payables',
    title: 'Aged Payables',
    description: 'What the business owes each supplier, by when it falls due.',
    category: 'financial',
    period: 'as_at',
    features: ['books'],
    permissions: ['books.view'],
    options: [AGE_BY],
    books: true,
  },
  {
    key: 'payroll-summary',
    title: 'Payroll Summary',
    description: 'Gross wages, PAYG withheld, super and net pay by employee, from the books.',
    category: 'people',
    period: 'range',
    features: ['books'],
    permissions: ['books.view', 'books.view_payroll'],
    books: true,
  },
  {
    key: 'hours-worked',
    title: 'Hours and Productivity',
    description:
      'Hours rostered, clocked and logged on projects, and tasks finished, for each person.',
    category: 'people',
    period: 'range',
    features: ['productivity'],
    permissions: ['productivity.view'],
  },
  {
    key: 'training-progress',
    title: 'Training Progress',
    description: 'How far each person is through the training assigned to them, and each course.',
    category: 'people',
    period: 'snapshot',
    features: ['training'],
    permissions: ['training.view_all'],
  },
  {
    key: 'stock-valuation',
    title: 'Stock Valuation and Movement',
    description:
      'Each item’s opening stock, what was received, used and wasted, closing stock and value.',
    category: 'inventory',
    period: 'range',
    features: ['inventory'],
    permissions: ['inventory.view'],
  },
  {
    key: 'gst-detail',
    title: 'GST Detail',
    description: 'Every taxed transaction behind 1A and 1B, by tax code, on either basis.',
    category: 'compliance',
    period: 'range',
    features: ['books'],
    permissions: ['books.view'],
    options: [
      {
        key: 'basis',
        label: 'GST basis',
        choices: [
          { value: 'accrual', label: 'Accrual (non-cash)' },
          { value: 'cash', label: 'Cash' },
        ],
      },
    ],
    books: true,
  },
  {
    key: 'tpar',
    title: 'Taxable Payments Annual Report',
    description:
      'Contractors paid for building, cleaning, courier, IT and security services in a financial year.',
    category: 'compliance',
    period: 'tax_year',
    features: ['books'],
    permissions: ['books.view', 'books.tax'],
    books: true,
  },
  {
    key: 'fbt',
    title: 'Fringe Benefits Tax',
    description: 'Benefits by type, the FBT payable and reportable amounts for an FBT year.',
    category: 'compliance',
    period: 'fbt_year',
    features: ['books'],
    permissions: ['books.view', 'books.tax'],
    books: true,
  },
  {
    key: 'sales',
    title: 'Sales Performance',
    description:
      'The conversion funnel, sources and win rate, results by owner, time in stage, lost reasons and activity.',
    category: 'sales',
    period: 'range',
    features: ['opportunities'],
    permissions: ['reports.view'],
  },
  {
    key: 'leads',
    title: 'Lead Performance',
    description:
      'Leads captured by source, how quickly they were contacted, handovers and response targets.',
    category: 'sales',
    period: 'range',
    features: ['leads'],
    permissions: ['reports.view'],
  },
];

const BY_KEY = new Map(REPORTS.map((report) => [report.key, report]));

export function findReport(key: string): ReportDefinition | undefined {
  return BY_KEY.get(key);
}

export function categoryLabel(key: ReportCategoryKey): string {
  return REPORT_CATEGORIES.find((category) => category.key === key)?.label ?? key;
}

/** Whether a person with these features and permissions may run this report. */
export function reportAvailable(
  report: ReportDefinition,
  features: readonly string[],
  has: (permission: PermissionKey) => boolean,
): boolean {
  return (
    has('reports.library') &&
    report.features.every((feature) => features.includes(feature)) &&
    report.permissions.every((permission) => has(permission))
  );
}

/** The library as one person sees it: only categories with a report they may run. */
export function libraryFor(
  features: readonly string[],
  has: (permission: PermissionKey) => boolean,
): { key: ReportCategoryKey; label: string; description: string; reports: ReportDefinition[] }[] {
  return REPORT_CATEGORIES.map((category) => ({
    ...category,
    reports: REPORTS.filter(
      (report) => report.category === category.key && reportAvailable(report, features, has),
    ),
  })).filter((category) => category.reports.length > 0);
}

/** A report's address in the library, with its period and options. */
export function reportHref(
  key: string,
  query: Record<string, string | number | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(name, String(value));
  }
  const search = params.toString();
  return `/reports/${key}${search ? `?${search}` : ''}`;
}
