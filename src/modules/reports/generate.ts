import 'server-only';

import { eq } from 'drizzle-orm';

import { users } from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { getBooksSettings } from '@/modules/books/queries';
import { hasPermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { findReport, reportAvailable, type ReportDefinition } from './catalog';
import { withComparison, type ReportBody, type ReportDocument } from './document';
import {
  agedReport,
  balanceSheetReport,
  cashFlowReport,
  generalLedgerReport,
  payrollSummaryReport,
  profitAndLossReport,
  trialBalanceReport,
} from './generators/financial';
import {
  fbtSummaryReport,
  gstDetailReport,
  hoursWorkedReport,
  leadsReport,
  salesReport,
  stockValuationReport,
  tparSummaryReport,
  trainingProgressReport,
} from './generators/operations';
import type { GeneratorInput } from './generators/types';
import {
  periodLabel,
  previousPeriod,
  resolvePeriod,
  type ReportQuery,
  type ResolvedPeriod,
} from './periods';

/**
 * Running a report from the library (ADR-120). Every page view, download and MeroAI request
 * generates the report again here, as the person, from the live data: nothing is cached or taken
 * from the browser, so a file or an answer can never show more than the person may see now.
 */

type Generator = (ctx: TenantContext, input: GeneratorInput) => Promise<ReportBody>;

const GENERATORS: Record<string, Generator> = {
  'profit-and-loss': profitAndLossReport,
  'balance-sheet': balanceSheetReport,
  'cash-flow': cashFlowReport,
  'trial-balance': trialBalanceReport,
  'general-ledger': generalLedgerReport,
  'aged-receivables': (ctx, input) => agedReport(ctx, input, 'receivables'),
  'aged-payables': (ctx, input) => agedReport(ctx, input, 'payables'),
  'payroll-summary': payrollSummaryReport,
  'hours-worked': hoursWorkedReport,
  'training-progress': (ctx) => trainingProgressReport(ctx),
  'stock-valuation': stockValuationReport,
  'gst-detail': gstDetailReport,
  tpar: tparSummaryReport,
  fbt: fbtSummaryReport,
  sales: salesReport,
  leads: leadsReport,
};

/** Whether this person may run this report: same answer as a report that does not exist. */
export function requireReport(ctx: TenantContext, key: string): ReportDefinition {
  const report = findReport(key);
  if (
    !report ||
    !GENERATORS[report.key] ||
    !reportAvailable(report, ctx.tenant.features, (permission) => hasPermission(ctx, permission))
  ) {
    throw new AppError('NOT_FOUND', 'Report not found.');
  }
  return report;
}

export type PreparedReport = {
  report: ReportDefinition;
  period: ResolvedPeriod;
  options: GeneratorInput['options'];
  /** The period asked for could not be used; the default is shown instead, with this reason. */
  problem: string | null;
  /** Set when the report cannot run yet (the books are not set up). */
  blocked: string | null;
  today: string;
  fyStartMonth: number;
};

/** Checks access and works out the period and options, without reading any figures yet. */
export async function prepareReport(
  ctx: TenantContext,
  key: string,
  query: Partial<ReportQuery>,
): Promise<PreparedReport> {
  const report = requireReport(ctx, key);
  const today = zonedToday(ctx.tenant.timezone);

  let fyStartMonth = 7;
  let blocked: string | null = null;
  if (report.books) {
    const settings = await getBooksSettings(ctx);
    if (settings) fyStartMonth = settings.financialYearStartMonth;
    else blocked = 'The books are not set up yet. Set them up in Finance → Books first.';
  }

  const { period, problem } = resolvePeriod(report.period, query, today, fyStartMonth, report.key);
  const options: GeneratorInput['options'] = {};
  for (const option of report.options ?? []) {
    if (option.key === 'by' && query.by) options.by = query.by;
    if (option.key === 'basis' && query.basis) options.basis = query.basis;
  }
  return { report, period, options, problem, blocked, today, fyStartMonth };
}

async function personName(ctx: TenantContext): Promise<string> {
  const [row] = await withRls(ctx, (tx) =>
    tx.select({ name: users.fullName }).from(users).where(eq(users.id, ctx.userId)).limit(1),
  );
  return row?.name ?? 'A member of the team';
}

async function body(ctx: TenantContext, prepared: PreparedReport, period: ResolvedPeriod) {
  const generate = GENERATORS[prepared.report.key];
  if (!generate) throw new AppError('NOT_FOUND', 'Report not found.');
  return generate(ctx, { period, options: prepared.options, fyStartMonth: prepared.fyStartMonth });
}

/**
 * The report itself, and the cycle before it when asked. The comparison is worked out here in
 * code (matched rows, exact cents), never by MeroAI.
 */
export async function generateReport(
  ctx: TenantContext,
  prepared: PreparedReport,
  { compare = false }: { compare?: boolean } = {},
): Promise<{ document: ReportDocument; previous: ReportDocument | null }> {
  if (prepared.blocked) throw new AppError('CONFLICT', prepared.blocked);
  const { report, period } = prepared;
  const [current, generatedBy] = await Promise.all([body(ctx, prepared, period), personName(ctx)]);

  const make = (part: ReportBody, at: ResolvedPeriod): ReportDocument => ({
    key: report.key,
    title: report.title,
    category: report.category,
    business: {
      name: ctx.tenant.name,
      legalName: ctx.tenant.legalName,
      businessNumber: ctx.tenant.businessNumber,
    },
    period: at,
    periodLabel: periodLabel(at),
    currency: ctx.tenant.currency,
    generatedAt: new Date().toISOString(),
    generatedBy,
    metrics: part.metrics,
    sections: part.sections,
    notes: part.notes,
    warnings: part.warnings,
    truncated: part.truncated ?? false,
    comparedWith: null,
  });

  const document = make(current, period);
  const before = compare ? previousPeriod(period, prepared.fyStartMonth) : null;
  if (!before) return { document, previous: null };

  const previous = make(await body(ctx, prepared, before), before);
  return { document: withComparison(document, previous, periodLabel(before)), previous };
}
