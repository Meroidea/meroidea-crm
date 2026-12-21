import type { ReportCategoryKey } from './catalog';
import type { ResolvedPeriod } from './periods';

/**
 * One shape for every report in the library (ADR-120). Generators fill it from the modules' own
 * queries; the page, the PDF, the CSV and MeroAI all read this one document, so what is seen,
 * downloaded and discussed can never differ.
 *
 * Money stays a decimal string ("1234.50") end to end; sums and differences are worked in whole
 * cents (bigint), never floating point.
 */

export type ColumnKind = 'text' | 'money' | 'number' | 'percent' | 'date';

export type ReportColumn = { label: string; kind: ColumnKind };

export type Cell = string | number | null;

export type RowStyle = 'normal' | 'heading' | 'subtotal' | 'total';

export type ReportRow = {
  /** Stable across periods (an account or item id, a name), for comparing with the cycle before. */
  key?: string;
  cells: Cell[];
  style?: RowStyle;
  /** Indented under the row before it (a document under its customer). */
  indent?: boolean;
  /** An address inside the app with the records behind this row. */
  href?: string;
};

export type ReportSection = {
  id: string;
  title?: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Shown instead of an empty table. */
  empty?: string;
  /** Draw the rows as bars too: which column names a row and which holds its value. */
  chart?: { label: number; value: number };
  /** The column compared with the cycle before, when a comparison is asked for. */
  compare?: number;
  note?: string;
};

export type ReportMetric = { key: string; label: string; value: Cell; kind: ColumnKind };

export type ReportDocument = {
  key: string;
  title: string;
  category: ReportCategoryKey;
  business: { name: string; legalName: string | null; businessNumber: string | null };
  period: ResolvedPeriod;
  periodLabel: string;
  currency: string;
  generatedAt: string;
  generatedBy: string;
  /** The headline figures, first on the page and in the PDF. */
  metrics: ReportMetric[];
  sections: ReportSection[];
  /** How the report was worked out, and what it leaves out. */
  notes: string[];
  /** Something the reader must know about these figures (pay hidden, books out of balance). */
  warnings: string[];
  /** Rows were left out because the report reached its size limit. */
  truncated: boolean;
  /** Set when a comparison with the cycle before was added. */
  comparedWith: { period: ResolvedPeriod; label: string } | null;
};

export type ReportBody = Pick<ReportDocument, 'metrics' | 'sections' | 'notes' | 'warnings'> & {
  truncated?: boolean;
};

export function rowCount(document: Pick<ReportDocument, 'sections'>): number {
  return document.sections.reduce((sum, section) => sum + section.rows.length, 0);
}

// ---------------------------------------------------------------------------------------------
// Exact arithmetic on decimal strings

const MONEY = /^-?\d+(\.\d+)?$/;

/** Cents from a decimal string; anything else is null. Fractions of a cent are dropped. */
export function centsOf(value: Cell): bigint | null {
  if (value === null || value === '') return null;
  const text = typeof value === 'number' ? value.toFixed(2) : value.trim();
  if (!MONEY.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = text.replace('-', '').split('.');
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  return negative ? -cents : cents;
}

export function formatCentsText(cents: bigint): string {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  return `${negative ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function numberOf(value: Cell): number | null {
  if (value === null || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Change and percentage change of one figure; null where it cannot be worked out. */
export function changeOf(
  kind: ColumnKind,
  current: Cell,
  previous: Cell,
): { change: Cell; percent: number | null } {
  if (kind === 'money') {
    const now = centsOf(current) ?? 0n;
    const before = centsOf(previous) ?? 0n;
    const change = now - before;
    const base = before < 0n ? -before : before;
    const percent = base === 0n ? null : Math.round(Number(change * 10_000n) / Number(base)) / 100;
    return { change: formatCentsText(change), percent };
  }
  if (kind === 'number' || kind === 'percent') {
    const now = numberOf(current) ?? 0;
    const before = numberOf(previous) ?? 0;
    const change = Math.round((now - before) * 100) / 100;
    const percent =
      kind === 'percent' || before === 0
        ? null
        : Math.round((change / Math.abs(before)) * 10_000) / 100;
    return { change, percent };
  }
  return { change: null, percent: null };
}

// ---------------------------------------------------------------------------------------------
// Comparing with the cycle before

const labelOf = (row: ReportRow, section: ReportSection) => {
  const index = section.columns.findIndex((column) => column.kind === 'text');
  const cell = row.cells[Math.max(0, index)];
  return cell === null || cell === undefined ? '' : String(cell);
};

const rowKey = (row: ReportRow, section: ReportSection) => row.key ?? labelOf(row, section);

/**
 * The report with the cycle before beside it: each comparable section gains "Previous" and
 * "Change" columns for its main figure, matched row by row (rows only in the earlier period are
 * added at the end of their section), and each metric carries its earlier value in a note.
 */
export function withComparison(
  current: ReportDocument,
  previous: ReportDocument,
  previousLabel: string,
): ReportDocument {
  const sections = current.sections.map((section): ReportSection => {
    const before = previous.sections.find((candidate) => candidate.id === section.id);
    if (section.compare === undefined || !before) return section;
    const column = section.compare;
    const kind = section.columns[column]?.kind ?? 'number';
    const earlier = new Map(before.rows.map((row) => [rowKey(row, before), row]));
    const seen = new Set<string>();
    const extend = (row: ReportRow, previousRow: ReportRow | undefined): ReportRow => {
      if (row.style === 'heading') return { ...row, cells: [...row.cells, null, null] };
      const now = row.cells[column] ?? null;
      const then = previousRow?.cells[column] ?? null;
      const { change } = changeOf(kind, now, then);
      return {
        ...row,
        cells: [...row.cells, kind === 'money' && then === null ? '0.00' : then, change],
      };
    };
    const rows = section.rows.map((row) => {
      const key = rowKey(row, section);
      seen.add(key);
      return extend(row, earlier.get(key));
    });
    for (const row of before.rows) {
      const key = rowKey(row, before);
      if (seen.has(key) || row.style === 'heading' || row.style === 'total') continue;
      // Only in the earlier period: shown with nothing now, so a line that stopped is visible.
      const blank: ReportRow = {
        ...row,
        href: undefined,
        cells: row.cells.map((cell, index) =>
          index === column
            ? kind === 'money'
              ? '0.00'
              : 0
            : section.columns[index]?.kind === 'text'
              ? cell
              : null,
        ),
      };
      const totalAt = rows.findIndex((candidate) => candidate.style === 'total');
      const added = extend(blank, row);
      if (totalAt === -1) rows.push(added);
      else rows.splice(totalAt, 0, added);
    }
    return {
      ...section,
      columns: [...section.columns, { label: 'Previous', kind }, { label: 'Change', kind }],
      rows,
    };
  });
  return {
    ...current,
    sections,
    comparedWith: { period: previous.period, label: previousLabel },
  };
}

export type MetricChange = {
  label: string;
  kind: ColumnKind;
  current: Cell;
  previous: Cell;
  change: Cell;
  percent: number | null;
};

export type RowChange = MetricChange & { section: string };

/** The headline figures and the biggest movers, for MeroAI to explain (it never subtracts). */
export function comparisonSummary(
  current: ReportDocument,
  previous: ReportDocument,
  limit = 40,
): { metrics: MetricChange[]; movers: RowChange[] } {
  const metrics = current.metrics.map((metric) => {
    const before = previous.metrics.find((candidate) => candidate.key === metric.key);
    const { change, percent } = changeOf(metric.kind, metric.value, before?.value ?? null);
    return {
      label: metric.label,
      kind: metric.kind,
      current: metric.value,
      previous: before?.value ?? null,
      change,
      percent,
    };
  });
  const movers: (RowChange & { size: number })[] = [];
  for (const section of current.sections) {
    if (section.compare === undefined) continue;
    const column = section.compare;
    const kind = section.columns[column]?.kind ?? 'number';
    const before = previous.sections.find((candidate) => candidate.id === section.id);
    const earlier = new Map((before?.rows ?? []).map((row) => [rowKey(row, before!), row]));
    const keys = new Set<string>();
    const consider = (label: string, now: Cell, then: Cell) => {
      const { change, percent } = changeOf(kind, now, then);
      const size =
        kind === 'money'
          ? Math.abs(Number(centsOf(change) ?? 0n))
          : Math.abs(numberOf(change) ?? 0) * 100;
      if (size === 0) return;
      movers.push({
        section: section.title ?? section.id,
        label,
        kind,
        current: now,
        previous: then,
        change,
        percent,
        size,
      });
    };
    for (const row of section.rows) {
      if (row.style === 'heading') continue;
      const key = rowKey(row, section);
      keys.add(key);
      consider(
        labelOf(row, section),
        row.cells[column] ?? null,
        earlier.get(key)?.cells[column] ?? null,
      );
    }
    for (const row of before?.rows ?? []) {
      const key = rowKey(row, before!);
      if (keys.has(key) || row.style === 'heading') continue;
      consider(labelOf(row, before!), null, row.cells[column] ?? null);
    }
  }
  movers.sort((a, b) => b.size - a.size);
  return {
    metrics,
    movers: movers.slice(0, limit).map((mover) => {
      const { size, ...rest } = mover;
      void size;
      return rest;
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// CSV

/**
 * The whole report as spreadsheet rows: a heading block, the metrics, then each section with its
 * own column headings. Figures are written as numbers so a spreadsheet can add them up.
 */
export function documentToCsvRows(
  document: ReportDocument,
  generatedAtText: string = document.generatedAt,
): Cell[][] {
  const plain = (kind: ColumnKind, cell: Cell): Cell => {
    if (cell === null) return '';
    if ((kind === 'money' || kind === 'number' || kind === 'percent') && typeof cell === 'string') {
      return MONEY.test(cell.trim()) ? Number(cell) : cell;
    }
    return cell;
  };
  const rows: Cell[][] = [
    [document.title],
    [document.business.legalName ?? document.business.name],
    [document.periodLabel],
    ...(document.comparedWith ? [[`Compared with ${document.comparedWith.label}`]] : []),
    [`Generated ${generatedAtText} by ${document.generatedBy}`],
    [],
  ];
  if (document.metrics.length > 0) {
    rows.push(['Summary']);
    for (const metric of document.metrics)
      rows.push([metric.label, plain(metric.kind, metric.value)]);
    rows.push([]);
  }
  for (const section of document.sections) {
    if (section.title) rows.push([section.title]);
    rows.push(section.columns.map((column) => column.label));
    for (const row of section.rows) {
      rows.push(
        row.cells.map((cell, index) => plain(section.columns[index]?.kind ?? 'text', cell)),
      );
    }
    if (section.rows.length === 0 && section.empty) rows.push([section.empty]);
    rows.push([]);
  }
  for (const warning of document.warnings) rows.push([`Warning: ${warning}`]);
  for (const note of document.notes) rows.push([note]);
  if (document.truncated)
    rows.push(['This report reached its size limit; some rows are not shown.']);
  return rows;
}

// ---------------------------------------------------------------------------------------------
// For the model

/**
 * The report as MeroAI reads it: the same figures, as plain data, capped at `maxRows` so a large
 * ledger cannot fill the model's window (the reader is told when rows were left out). Links and
 * ids stay out: the model has no use for them.
 */
export function documentForModel(document: ReportDocument, maxRows = 400) {
  let budget = maxRows;
  let omitted = 0;
  const sections = document.sections.map((section) => {
    const rows = section.rows
      .filter(() => {
        if (budget > 0) {
          budget -= 1;
          return true;
        }
        omitted += 1;
        return false;
      })
      .map((row) =>
        Object.fromEntries(
          section.columns.map((column, index) => [column.label, row.cells[index] ?? null]),
        ),
      );
    return {
      title: section.title ?? null,
      columns: section.columns.map((column) => `${column.label} (${column.kind})`),
      rows,
      note: section.note ?? null,
    };
  });
  return {
    report: document.title,
    business: document.business.legalName ?? document.business.name,
    period: document.periodLabel,
    comparedWith: document.comparedWith?.label ?? null,
    currency: document.currency,
    metrics: document.metrics.map((metric) => ({
      label: metric.label,
      value: metric.value,
      kind: metric.kind,
    })),
    sections,
    warnings: document.warnings,
    notes: document.notes,
    rowsLeftOut: omitted,
    reportTruncated: document.truncated,
  };
}
