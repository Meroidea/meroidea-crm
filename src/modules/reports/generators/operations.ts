import 'server-only';

import { addDaysToDate, zonedDateToInstant } from '@/lib/dates';
import { getBasSettings } from '@/modules/books/bas-queries';
import { GST_BASIS_LABELS } from '@/modules/books/bas';
import { FBT_CATEGORIES } from '@/modules/books/fbt';
import { fbtYearReport } from '@/modules/books/fbt-queries';
import { gstDetail } from '@/modules/books/report-queries';
import { tparReport } from '@/modules/books/tpar-queries';
import { stockValuation } from '@/modules/inventory/valuation';
import { getProductivity } from '@/modules/productivity/queries';
import { getLeadReports } from '@/modules/reports/lead-queries';
import { getReports, type ReportWindow } from '@/modules/reports/queries';
import { getTeamProgress } from '@/modules/training/queries';
import { formatCalendarDate } from '@/lib/format';
import type { TenantContext } from '@/server/context';

import { centsOf, formatCentsText, type ReportBody, type ReportRow } from '../document';
import type { ResolvedPeriod } from '../periods';
import type { GeneratorInput } from './types';

/**
 * Human resources, inventory, compliance and sales reports (ADR-120), laid out from each
 * module's own queries. Those queries already check the person's permissions and scope and read
 * under RLS; nothing here widens what they return.
 */

function range(period: ResolvedPeriod): { from: string; to: string } {
  if (period.kind !== 'range') throw new Error('This report needs a period.');
  return period;
}

/** A period of local days as the instants the activity queries compare against. */
function windowOf(ctx: TenantContext, period: ResolvedPeriod): ReportWindow {
  const { from, to } = range(period);
  return {
    from: zonedDateToInstant(ctx.tenant.timezone, from),
    until: zonedDateToInstant(ctx.tenant.timezone, addDaysToDate(to, 1)),
  };
}

const hours = (minutes: number | null) => (minutes === null ? null : Math.round(minutes / 6) / 10);
const centsText = (cents: number) => formatCentsText(BigInt(cents));
const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

function totalOf(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
}

/** Which records a scoped report covers for this person. */
function scopeNote(ctx: TenantContext): string {
  const scope = ctx.grants.get('reports.view');
  if (scope === 'own') return 'Showing your own records only.';
  if (scope === 'team') return 'Showing your team’s records.';
  return 'Showing the whole business.';
}

// ---------------------------------------------------------------------------------------------
// Human resources

export async function hoursWorkedReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const rows = await getProductivity(ctx, range(period));
  const rostered = totalOf(rows.map((row) => row.rosteredMinutes));
  const clocked = totalOf(rows.map((row) => row.clockedMinutes));
  const project = totalOf(rows.map((row) => row.projectMinutes));
  const tasks = totalOf(rows.map((row) => row.tasksCompleted));
  const hidden = rows.some(
    (row) =>
      row.clockedMinutes === null || row.rosteredMinutes === null || row.projectMinutes === null,
  );
  return {
    metrics: [
      { key: 'rostered', label: 'Hours rostered', value: hours(rostered), kind: 'number' },
      { key: 'clocked', label: 'Hours clocked', value: hours(clocked), kind: 'number' },
      { key: 'project', label: 'Hours on projects', value: hours(project), kind: 'number' },
      { key: 'tasks', label: 'Tasks finished', value: tasks, kind: 'number' },
      { key: 'people', label: 'People', value: rows.length, kind: 'number' },
    ],
    sections: [
      {
        id: 'people',
        columns: [
          { label: 'Person', kind: 'text' },
          { label: 'Rostered hours', kind: 'number' },
          { label: 'Clocked hours', kind: 'number' },
          { label: 'Project hours', kind: 'number' },
          { label: 'Tasks finished', kind: 'number' },
          { label: 'On time %', kind: 'percent' },
          { label: 'Overdue now', kind: 'number' },
        ],
        rows: rows.map((row) => ({
          key: row.userId,
          cells: [
            row.fullName,
            hours(row.rosteredMinutes),
            hours(row.clockedMinutes),
            hours(row.projectMinutes),
            row.tasksCompleted,
            row.tasksWithDueDate ? percent(row.tasksOnTime ?? 0, row.tasksWithDueDate) : null,
            row.tasksOverdue,
          ],
        })),
        empty: 'Nobody is active in this business.',
        compare: 2,
      },
    ],
    notes: [
      'Rostered hours count published shifts that have started, less breaks. Clocked hours are finished clock-ins that were not rejected, less breaks. Project hours are time logged on project tasks. Tasks are project tasks finished in the period; "on time" means finished by their due day.',
    ],
    warnings: hidden
      ? [
          'Some columns are blank: your role cannot see everyone’s roster, timesheets or projects, so those totals are not shown.',
        ]
      : [],
  };
}

export async function trainingProgressReport(ctx: TenantContext): Promise<ReportBody> {
  const { people, courses } = await getTeamProgress(ctx);
  const assigned = people.filter((person) => person.total > 0);
  const complete = assigned.filter((person) => person.passed === person.total).length;
  const average =
    assigned.length === 0
      ? null
      : Math.round(assigned.reduce((sum, person) => sum + person.percent, 0) / assigned.length);
  return {
    metrics: [
      { key: 'people', label: 'People with training', value: assigned.length, kind: 'number' },
      { key: 'complete', label: 'Fully trained', value: complete, kind: 'number' },
      { key: 'average', label: 'Average progress', value: average, kind: 'percent' },
      { key: 'courses', label: 'Published courses', value: courses.length, kind: 'number' },
    ],
    sections: [
      {
        id: 'people',
        title: 'People',
        columns: [
          { label: 'Person', kind: 'text' },
          { label: 'Role', kind: 'text' },
          { label: 'Modules passed', kind: 'number' },
          { label: 'Modules assigned', kind: 'number' },
          { label: 'Progress %', kind: 'percent' },
        ],
        rows: people.map((person) => ({
          key: person.userId,
          cells: [
            person.fullName,
            person.roleName,
            person.passed,
            person.total,
            person.total > 0 ? person.percent : null,
          ],
          href: `/training/team/${person.userId}`,
        })),
        empty: 'Nobody is active in this business.',
      },
      {
        id: 'courses',
        title: 'Courses',
        columns: [
          { label: 'Course', kind: 'text' },
          { label: 'People assigned', kind: 'number' },
          { label: 'Average progress %', kind: 'percent' },
        ],
        rows: courses.map((course) => ({
          key: course.id,
          cells: [course.title, course.people, course.people > 0 ? course.percent : null],
        })),
        chart: { label: 0, value: 2 },
        empty: 'No published courses.',
      },
    ],
    notes: [
      'Progress is modules passed out of modules assigned, by role, department or person. A course’s average is across the people assigned to it.',
    ],
    warnings: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Inventory

export async function stockValuationReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const { from, to } = range(period);
  const report = await stockValuation(ctx, from, to);
  return {
    metrics: [
      {
        key: 'closing_value',
        label: 'Closing stock value',
        value: report.closingValue,
        kind: 'money',
      },
      { key: 'used_value', label: 'Cost of stock used', value: report.usedValue, kind: 'money' },
      {
        key: 'shrinkage_value',
        label: 'Shrinkage value',
        value: report.shrinkageValue,
        kind: 'money',
      },
      { key: 'items', label: 'Items', value: report.rows.length, kind: 'number' },
    ],
    sections: [
      {
        id: 'items',
        columns: [
          { label: 'Item', kind: 'text' },
          { label: 'Category', kind: 'text' },
          { label: 'Opening', kind: 'number' },
          { label: 'Received', kind: 'number' },
          { label: 'Used', kind: 'number' },
          { label: 'Wasted', kind: 'number' },
          { label: 'Adjusted', kind: 'number' },
          { label: 'Closing', kind: 'number' },
          { label: 'Unit cost', kind: 'money' },
          { label: 'Closing value', kind: 'money' },
        ],
        rows: report.rows.map((row) => ({
          key: row.id,
          cells: [
            `${row.name}${row.sku ? ` (${row.sku})` : ''} · ${row.unit}`,
            row.category,
            row.opening,
            row.received,
            row.used,
            row.wasted,
            row.adjustments,
            row.closing,
            row.unitCost,
            row.closingValue,
          ],
          href: `/inventory/${row.id}`,
        })),
        empty: 'No stock items.',
        compare: 9,
      },
    ],
    notes: [
      'Values use each item’s recorded unit cost (the cost basis); the cost of what was used is estimated the same way. Stock is not posted to the books, so the cost of goods sold in the Profit and Loss remains the accounting figure. Year-end trading stock may be valued at cost, market selling value or replacement value; ask your accountant which to use.',
      'Shrinkage is what went without being used: wasted, plus stock found missing at corrections and stocktakes.',
    ],
    warnings:
      report.uncosted > 0
        ? [
            `${report.uncosted} item${report.uncosted === 1 ? ' holds' : 's hold'} stock without a unit cost and ${report.uncosted === 1 ? 'is' : 'are'} left out of the values.`,
          ]
        : [],
  };
}

// ---------------------------------------------------------------------------------------------
// Compliance

const SIDE_TITLE = {
  sales: 'GST on sales (1A)',
  purchases: 'GST on purchases (1B)',
  none: 'Not on the statement',
} as const;

export async function gstDetailReport(
  ctx: TenantContext,
  { period, options }: GeneratorInput,
): Promise<ReportBody> {
  const { from, to } = range(period);
  const basis = options.basis ?? (await getBasSettings(ctx)).gstBasis;
  const detail = await gstDetail(ctx, from, to, basis);
  return {
    metrics: [
      { key: 'sales', label: 'GST on sales (1A)', value: detail.gstOnSales, kind: 'money' },
      {
        key: 'purchases',
        label: 'GST on purchases (1B)',
        value: detail.gstOnPurchases,
        kind: 'money',
      },
      { key: 'net', label: 'Net GST', value: detail.net, kind: 'money' },
      ...(detail.gstAccountMovement !== null
        ? [
            {
              key: 'account',
              label: 'GST account movement',
              value: detail.gstAccountMovement,
              kind: 'money' as const,
            },
          ]
        : []),
    ],
    sections: [
      {
        id: 'codes',
        title: 'By tax code',
        columns: [
          { label: 'Tax code', kind: 'text' },
          { label: 'Side', kind: 'text' },
          { label: 'Including GST', kind: 'money' },
          { label: 'Excluding GST', kind: 'money' },
          { label: 'GST', kind: 'money' },
        ],
        rows: detail.groups.map((group) => ({
          key: group.taxCode,
          cells: [group.taxCode, SIDE_TITLE[group.side], group.gross, group.net, group.gst],
        })),
        empty: 'No taxed transactions in this period.',
        compare: 4,
      },
      ...detail.groups.map((group) => ({
        id: `code:${group.taxCode}`,
        title: `${group.taxCode} · ${SIDE_TITLE[group.side]}`,
        columns: [
          { label: 'Date', kind: 'date' as const },
          { label: 'Entry', kind: 'text' as const },
          { label: 'Description', kind: 'text' as const },
          { label: 'Account', kind: 'text' as const },
          { label: 'Labels', kind: 'text' as const },
          { label: 'Including GST', kind: 'money' as const },
          { label: 'GST', kind: 'money' as const },
        ],
        rows: [
          ...group.rows.map((row): ReportRow => ({
            key: `${row.entryId}:${row.account}`,
            cells: [
              row.date,
              `#${row.entryNumber}`,
              row.description,
              row.account,
              row.labels.join(' '),
              row.gross,
              row.gst,
            ],
            href: `/books/entries/${row.entryId}`,
          })),
          {
            key: 'total',
            cells: ['Total', null, null, null, null, group.gross, group.gst],
            style: 'total' as const,
          },
        ],
      })),
    ],
    notes: [
      `${GST_BASIS_LABELS[basis]}. Worked out exactly as the BAS is, line by line, before cents are left off: the GST recorded on each line (accounts method), G labels including GST. On the cash basis an invoice or bill counts as it is paid, in proportion. Late entries carried to a statement are shown on the BAS itself, not here.`,
    ],
    warnings: [],
  };
}

export async function tparSummaryReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  if (period.kind !== 'tax_year') throw new Error('This report needs a financial year.');
  const report = await tparReport(ctx, `${period.year}-07-01`);
  const reportable = report.rows.filter((row) => row.grossCents > 0);
  const incomplete = reportable.filter((row) => row.missing.length > 0);
  return {
    metrics: [
      { key: 'payees', label: 'Payees to report', value: reportable.length, kind: 'number' },
      {
        key: 'gross',
        label: 'Gross paid',
        value: centsText(report.totals.grossCents),
        kind: 'money',
      },
      {
        key: 'gst',
        label: 'GST included',
        value: centsText(report.totals.gstCents),
        kind: 'money',
      },
      { key: 'due', label: 'Due', value: report.dueDate, kind: 'date' },
    ],
    sections: [
      {
        id: 'payees',
        title: 'Payees',
        columns: [
          { label: 'Payee', kind: 'text' },
          { label: 'ABN', kind: 'text' },
          { label: 'Gross paid', kind: 'money' },
          { label: 'GST', kind: 'money' },
          { label: 'Tax withheld', kind: 'money' },
          { label: 'Missing', kind: 'text' },
        ],
        rows: reportable.map((row) => ({
          key: row.payee.name,
          cells: [
            row.payee.name,
            row.payee.abn,
            centsText(row.grossCents),
            centsText(row.gstCents),
            centsText(row.withheldCents),
            row.missing.join(', ') || null,
          ],
        })),
        empty: 'No reportable payments in this year.',
        compare: 2,
      },
      {
        id: 'unsorted',
        title: 'Paid but not yet sorted',
        columns: [
          { label: 'Name paid', kind: 'text' },
          { label: 'Amount', kind: 'money' },
          { label: 'Payments', kind: 'number' },
        ],
        rows: report.unsorted.map((row) => ({
          key: row.name,
          cells: [row.name, centsText(row.grossCents), row.payments],
        })),
        note: 'Mark each as reportable or not in Books, TPAR.',
      },
    ],
    notes: [
      `Payments made ${formatCalendarDate(report.year.start)} to ${formatCalendarDate(report.year.end)}, by bill payment (the paid part of each bill with its share of GST) and by money out to a named payee. Due ${formatCalendarDate(report.dueDate)}. Payee details, exclusions and the file for the ATO are prepared in Books, TPAR.`,
    ],
    warnings:
      incomplete.length > 0
        ? [
            `${incomplete.length} payee${incomplete.length === 1 ? ' is' : 's are'} missing details the ATO needs.`,
          ]
        : [],
  };
}

export async function fbtSummaryReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  if (period.kind !== 'fbt_year') throw new Error('This report needs an FBT year.');
  const report = await fbtYearReport(ctx, period.year);
  const result = report.result;
  return {
    metrics: result
      ? [
          {
            key: 'type1',
            label: 'Type 1 aggregate',
            value: centsText(result.type1Cents),
            kind: 'money',
          },
          {
            key: 'type2',
            label: 'Type 2 aggregate',
            value: centsText(result.type2Cents),
            kind: 'money',
          },
          {
            key: 'taxable',
            label: 'Fringe benefits taxable amount',
            value: centsText(result.taxableAmountCents),
            kind: 'money',
          },
          { key: 'fbt', label: 'FBT payable', value: centsText(result.fbtCents), kind: 'money' },
          {
            key: 'instalments',
            label: 'Instalments paid',
            value: centsText(report.instalmentsCents),
            kind: 'money',
          },
          {
            key: 'balance',
            label: 'Balance owing',
            value: centsText(result.fbtCents - report.instalmentsCents),
            kind: 'money',
          },
        ]
      : [
          {
            key: 'benefits',
            label: 'Benefits recorded',
            value: report.benefits.length,
            kind: 'number',
          },
        ],
    sections: [
      {
        id: 'benefits',
        title: 'Benefits',
        columns: [
          { label: 'Provided to', kind: 'text' },
          { label: 'Benefit', kind: 'text' },
          { label: 'Gross value', kind: 'money' },
          { label: 'Employee contribution', kind: 'money' },
          { label: 'Taxable value', kind: 'money' },
          { label: 'GST-creditable', kind: 'text' },
        ],
        rows: report.benefits.map((benefit) => ({
          key: benefit.id,
          cells: [
            benefit.recipient,
            FBT_CATEGORIES[benefit.category].label,
            benefit.grossValue,
            benefit.employeeContribution,
            benefit.taxableValue,
            benefit.gstCreditable ? 'Yes (type 1)' : 'No (type 2)',
          ],
        })),
        empty: 'No benefits recorded for this FBT year.',
        compare: 4,
      },
      {
        id: 'reportable',
        title: 'Reportable fringe benefits',
        columns: [
          { label: 'Employee', kind: 'text' },
          { label: 'Taxable value', kind: 'money' },
          { label: 'Reportable amount', kind: 'money' },
        ],
        rows: (result?.reportable ?? []).map((row) => ({
          key: row.recipient,
          cells: [row.recipient, centsText(row.taxableCents), centsText(row.amountCents)],
        })),
        empty: 'Nobody’s reportable benefits are over the threshold.',
      },
    ],
    notes: [
      `FBT year ${formatCalendarDate(report.dates.start)} to ${formatCalendarDate(report.dates.end)}. Return due ${formatCalendarDate(report.due.self)} (${formatCalendarDate(report.due.agent)} through a tax agent). Benefits are recorded and changed in Books, FBT.`,
    ],
    warnings: report.rates
      ? []
      : ['The FBT rates for this year are not known yet, so the tax is not worked out.'],
  };
}

// ---------------------------------------------------------------------------------------------
// Sales

export async function salesReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const report = await getReports(ctx, windowOf(ctx, period));
  const labels = ctx.tenant.labels;
  const created = report.funnel[0]?.reached ?? 0;
  const won = report.byOwner.reduce((sum, row) => sum + row.won, 0);
  const wonValue = formatCentsText(
    report.byOwner.reduce((sum, row) => sum + (centsOf(row.value) ?? 0n), 0n),
  );
  const followTotal = report.followUp.onTime + report.followUp.late;
  const plural = labels.opportunity.plural;
  return {
    metrics: [
      { key: 'created', label: `${plural} created`, value: created, kind: 'number' },
      { key: 'won', label: `${plural} won`, value: won, kind: 'number' },
      ...(report.showMoney
        ? [{ key: 'won_value', label: 'Value won', value: wonValue, kind: 'money' as const }]
        : []),
      {
        key: 'on_time',
        label: 'Follow-ups on time',
        value: percent(report.followUp.onTime, followTotal),
        kind: 'percent',
      },
      {
        key: 'overdue',
        label: 'Follow-ups overdue now',
        value: report.followUp.overdue,
        kind: 'number',
      },
    ],
    sections: [
      {
        id: 'funnel',
        title: 'Conversion funnel',
        note: `Of the ${plural.toLowerCase()} created in this period, how many reached each stage.`,
        columns: [
          { label: 'Stage', kind: 'text' },
          { label: 'Reached', kind: 'number' },
          { label: '% of created', kind: 'percent' },
        ],
        rows:
          created === 0
            ? []
            : report.funnel.map((step) => ({
                key: step.stage,
                cells: [step.stage, step.reached, percent(step.reached, created)],
              })),
        chart: { label: 0, value: 1 },
        empty: `No ${plural.toLowerCase()} created in this period.`,
        compare: 1,
      },
      {
        id: 'sources',
        title: 'Sources and win rate',
        columns: [
          { label: 'Source', kind: 'text' },
          { label: 'Created', kind: 'number' },
          { label: 'Won', kind: 'number' },
          { label: 'Lost', kind: 'number' },
          { label: 'Win rate %', kind: 'percent' },
        ],
        rows: report.bySource.map((row) => ({
          key: row.name,
          cells: [row.name, row.created, row.won, row.lost, percent(row.won, row.won + row.lost)],
        })),
        empty: 'No data in this period.',
        compare: 1,
      },
      {
        id: 'owners',
        title: 'By owner',
        columns: [
          { label: 'Owner', kind: 'text' },
          { label: 'New', kind: 'number' },
          { label: 'Won', kind: 'number' },
          ...(report.showMoney ? [{ label: 'Won value', kind: 'money' as const }] : []),
        ],
        rows: report.byOwner
          .filter((row) => row.created > 0 || row.won > 0)
          .map((row) => ({
            key: row.name,
            cells: [row.name, row.created, row.won, ...(report.showMoney ? [row.value] : [])],
          })),
        empty: 'No data in this period.',
        compare: 2,
      },
      {
        id: 'follow_up',
        title: 'Follow-up discipline',
        note: 'Tasks due in this period.',
        columns: [
          { label: 'Tasks', kind: 'text' },
          { label: 'Count', kind: 'number' },
        ],
        rows: [
          { key: 'on_time', cells: ['Completed on time', report.followUp.onTime] },
          { key: 'late', cells: ['Completed late', report.followUp.late] },
          { key: 'overdue', cells: ['Overdue now', report.followUp.overdue] },
          { key: 'open', cells: ['Upcoming', report.followUp.open] },
        ],
        compare: 1,
      },
      {
        id: 'time_in_stage',
        title: 'Time in stage',
        note: 'Average days per visit: where things stall.',
        columns: [
          { label: 'Stage', kind: 'text' },
          { label: 'Average days', kind: 'number' },
          { label: 'Visits', kind: 'number' },
        ],
        rows: report.timeInStage.map((row) => ({
          key: row.stage,
          cells: [row.stage, row.avgDays, row.visits],
        })),
        chart: { label: 0, value: 1 },
        empty: 'Stage history builds up as deals move.',
        compare: 1,
      },
      {
        id: 'lost',
        title: 'Why deals are lost',
        columns: [
          { label: 'Reason', kind: 'text' },
          { label: 'Lost', kind: 'number' },
        ],
        rows: report.lostReasons.map((row) => ({ key: row.name, cells: [row.name, row.count] })),
        chart: { label: 0, value: 1 },
        empty: 'Nothing lost in this period.',
        compare: 1,
      },
      {
        id: 'activity',
        title: 'Activity by person',
        columns: [
          { label: 'Person', kind: 'text' },
          { label: 'Calls', kind: 'number' },
          { label: 'Emails', kind: 'number' },
          { label: 'Meetings', kind: 'number' },
          { label: 'Notes and messages', kind: 'number' },
          { label: 'Total', kind: 'number' },
        ],
        rows: report.activityByUser.map((row) => ({
          key: row.name,
          cells: [row.name, row.calls, row.emails, row.meetings, row.notes, row.total],
        })),
        empty: 'No activity logged in this period.',
        compare: 5,
      },
    ],
    notes: [
      `${scopeNote(ctx)}${report.showMoney ? '' : ' Values are hidden: your access to amounts does not reach as far as this report.'}`,
    ],
    warnings: [],
  };
}

export async function leadsReport(
  ctx: TenantContext,
  { period }: GeneratorInput,
): Promise<ReportBody> {
  const report = await getLeadReports(ctx, windowOf(ctx, period));
  const captured = report.funnel[0]?.count ?? 0;
  const reasons = (id: string, title: string, rows: { name: string; count: number }[]) => ({
    id,
    title,
    columns: [
      { label: 'Reason', kind: 'text' as const },
      { label: 'Count', kind: 'number' as const },
    ],
    rows: rows.map((row) => ({ key: row.name, cells: [row.name, row.count] })),
    chart: { label: 0, value: 1 },
    empty: 'None in this period.',
    compare: 1,
  });
  return {
    metrics: [
      { key: 'captured', label: 'Leads captured', value: captured, kind: 'number' },
      ...report.funnel.slice(1).map((step) => ({
        key: step.step.toLowerCase(),
        label: step.step,
        value: step.count,
        kind: 'number' as const,
      })),
      {
        key: 'first_contact_overdue',
        label: 'First contact overdue now',
        value: report.sla.firstContactOverdue,
        kind: 'number',
      },
    ],
    sections: [
      {
        id: 'funnel',
        title: 'Lead funnel',
        columns: [
          { label: 'Step', kind: 'text' },
          { label: 'Leads', kind: 'number' },
          { label: '% of captured', kind: 'percent' },
        ],
        rows:
          captured === 0
            ? []
            : report.funnel.map((step) => ({
                key: step.step,
                cells: [step.step, step.count, percent(step.count, captured)],
              })),
        chart: { label: 0, value: 1 },
        empty: 'No leads captured in this period.',
        compare: 1,
      },
      {
        id: 'sources',
        title: 'By source',
        columns: [
          { label: 'Source', kind: 'text' },
          { label: 'Captured', kind: 'number' },
          { label: 'Contacted', kind: 'number' },
          { label: 'Qualified', kind: 'number' },
          { label: 'Converted', kind: 'number' },
          { label: 'Closed', kind: 'number' },
          { label: 'Won', kind: 'number' },
        ],
        rows: report.bySource.map((row) => ({
          key: `${row.source}/${row.subSource ?? ''}`,
          cells: [
            row.subSource ? `${row.source} · ${row.subSource}` : row.source,
            row.created,
            row.contacted,
            row.qualified,
            row.converted,
            row.closed,
            row.won,
          ],
        })),
        empty: 'No leads captured in this period.',
        compare: 1,
      },
      {
        id: 'first_contact',
        title: 'First contact and handover',
        columns: [
          { label: 'Person', kind: 'text' },
          { label: 'Leads', kind: 'number' },
          { label: 'Contacted', kind: 'number' },
          { label: 'Average hours to first contact', kind: 'number' },
          { label: 'Within target', kind: 'number' },
          { label: 'Handed over', kind: 'number' },
          { label: 'Accepted', kind: 'number' },
          { label: 'Rejected', kind: 'number' },
        ],
        rows: report.sdr.map((row) => ({
          key: row.name,
          cells: [
            row.name,
            row.leads,
            row.contacted,
            row.avgHoursToFirstContact,
            row.withinSla,
            row.handedOver,
            row.accepted,
            row.rejected,
          ],
        })),
        empty: 'No leads worked in this period.',
        compare: 2,
      },
      {
        id: 'reps',
        title: 'Handovers received',
        columns: [
          { label: 'Person', kind: 'text' },
          { label: 'Received', kind: 'number' },
          { label: 'Accepted', kind: 'number' },
          { label: 'Rejected', kind: 'number' },
          { label: 'Average hours to decide', kind: 'number' },
          { label: 'Waiting now', kind: 'number' },
          { label: 'Overdue now', kind: 'number' },
        ],
        rows: report.reps.map((row) => ({
          key: row.name,
          cells: [
            row.name,
            row.received,
            row.accepted,
            row.rejected,
            row.avgHoursToDecide,
            row.waiting,
            row.overdue,
          ],
        })),
        empty: 'No handovers in this period.',
        compare: 1,
      },
      reasons('disqualify', 'Why leads were closed', report.disqualifyReasons),
      reasons('reject', 'Why handovers were rejected', report.rejectReasons),
      {
        id: 'owners',
        title: 'Leads by owner, as things stand',
        columns: [
          { label: 'Owner', kind: 'text' },
          { label: 'New', kind: 'number' },
          { label: 'Working', kind: 'number' },
          { label: 'Returned', kind: 'number' },
          { label: 'Waiting for acceptance', kind: 'number' },
          { label: 'Converted', kind: 'number' },
          { label: 'Closed', kind: 'number' },
          { label: 'Total', kind: 'number' },
        ],
        rows: report.owners.map((row) => ({
          key: row.name,
          cells: [
            row.name,
            row.new,
            row.working,
            row.returned,
            row.pending,
            row.converted,
            row.closed,
            row.total,
          ],
        })),
        empty: 'No leads.',
      },
      {
        id: 'targets',
        title: 'Response targets, as things stand',
        columns: [
          { label: 'Target', kind: 'text' },
          { label: 'Leads over it', kind: 'number' },
        ],
        rows: [
          {
            key: 'unassigned',
            cells: [
              `Unassigned for over ${report.sla.unassignedHours} hours`,
              report.sla.unassignedOver,
            ],
          },
          {
            key: 'first_contact',
            cells: [
              `Not contacted within ${report.sla.firstContactHours} hours`,
              report.sla.firstContactOverdue,
            ],
          },
          {
            key: 'acceptance',
            cells: ['Handover not accepted in time', report.sla.acceptanceOverdue],
          },
          {
            key: 'stale',
            cells: [`No activity for ${report.sla.staleLeadDays} days`, report.sla.stale],
          },
        ],
      },
    ],
    notes: [
      'How leads were worked follows the leads captured in the period, so each is counted once however long it takes; handover decisions follow the events in the period; the owner and target views are as things stand now.',
      scopeNote(ctx),
    ],
    warnings: [],
  };
}
