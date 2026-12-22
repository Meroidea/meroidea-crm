import { describe, expect, it } from 'vitest';

import {
  REPORTS,
  reportAvailable,
  libraryFor,
  type ReportDefinition,
} from '@/modules/reports/catalog';
import {
  changeOf,
  comparisonSummary,
  documentForModel,
  documentToCsvRows,
  withComparison,
  type ReportDocument,
} from '@/modules/reports/document';
import { formatCell, formatMoneyExact } from '@/modules/reports/format-cell';
import { previousPeriod, resolvePeriod } from '@/modules/reports/periods';

/* The report library's pure parts (ADR-120): access rules, periods, comparison and files. */

const doc = (overrides: Partial<ReportDocument>): ReportDocument => ({
  key: 'profit-and-loss',
  title: 'Profit and Loss',
  category: 'financial',
  business: { name: 'Example Co', legalName: 'Example Co Pty Ltd', businessNumber: null },
  period: { kind: 'range', from: '2026-11-01', to: '2026-11-30' },
  periodLabel: '1 Nov 2026 to 30 Nov 2026',
  currency: 'AUD',
  generatedAt: '2026-12-01T00:00:00.000Z',
  generatedBy: 'Alex Example',
  metrics: [{ key: 'income', label: 'Total income', value: '1500.00', kind: 'money' }],
  sections: [
    {
      id: 'income',
      title: 'Income',
      columns: [
        { label: 'Account', kind: 'text' },
        { label: 'Amount', kind: 'money' },
      ],
      rows: [
        { key: 'sales', cells: ['Sales', '1000.00'], href: '/books/accounts/a' },
        { key: 'other', cells: ['Other income', '500.00'] },
        { key: 'total', cells: ['Total income', '1500.00'], style: 'total' },
      ],
      compare: 1,
    },
  ],
  notes: [],
  warnings: [],
  truncated: false,
  comparedWith: null,
  ...overrides,
});

describe('who may run a report', () => {
  const report = REPORTS.find((item) => item.key === 'payroll-summary') as ReportDefinition;
  const all = ['books', 'reports'];

  it('needs the library, the features and every data permission', () => {
    const has = (granted: string[]) => (permission: string) => granted.includes(permission);
    expect(
      reportAvailable(report, all, has(['reports.library', 'books.view', 'books.view_payroll'])),
    ).toBe(true);
    // Managers cannot see pay: without books.view_payroll there is no payroll report.
    expect(reportAvailable(report, all, has(['reports.library', 'books.view']))).toBe(false);
    expect(reportAvailable(report, all, has(['books.view', 'books.view_payroll']))).toBe(false);
    expect(
      reportAvailable(
        report,
        ['reports'],
        has(['reports.library', 'books.view', 'books.view_payroll']),
      ),
    ).toBe(false);
  });

  it('lists only categories with something to run', () => {
    const library = libraryFor(['inventory', 'reports'], (permission) =>
      ['reports.library', 'inventory.view'].includes(permission),
    );
    expect(library.map((category) => category.key)).toEqual(['inventory']);
  });

  it('gives every report a unique key in a known category', () => {
    expect(new Set(REPORTS.map((item) => item.key)).size).toBe(REPORTS.length);
  });
});

describe('periods', () => {
  it('compares a whole month with the month before', () => {
    expect(previousPeriod({ kind: 'range', from: '2026-03-01', to: '2026-03-31' }, 7)).toEqual({
      kind: 'range',
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });

  it('compares a quarter with the quarter before', () => {
    expect(previousPeriod({ kind: 'range', from: '2026-07-01', to: '2026-09-30' }, 7)).toEqual({
      kind: 'range',
      from: '2026-04-01',
      to: '2026-06-30',
    });
  });

  it('compares a financial year to date with the same part of last year', () => {
    expect(previousPeriod({ kind: 'range', from: '2026-07-01', to: '2026-12-15' }, 7)).toEqual({
      kind: 'range',
      from: '2025-07-01',
      to: '2025-12-15',
    });
  });

  it('compares any other range with the same number of days before', () => {
    expect(previousPeriod({ kind: 'range', from: '2026-03-10', to: '2026-03-19' }, 7)).toEqual({
      kind: 'range',
      from: '2026-02-28',
      to: '2026-03-09',
    });
  });

  it('compares a year end with the year end before, and tax years with the year before', () => {
    expect(previousPeriod({ kind: 'as_at', asAt: '2026-06-30' }, 7)).toEqual({
      kind: 'as_at',
      asAt: '2025-06-30',
    });
    expect(previousPeriod({ kind: 'as_at', asAt: '2026-03-31' }, 7)).toEqual({
      kind: 'as_at',
      asAt: '2025-12-31',
    });
    expect(previousPeriod({ kind: 'tax_year', year: 2025 }, 7)).toEqual({
      kind: 'tax_year',
      year: 2024,
    });
    expect(previousPeriod({ kind: 'snapshot', asAt: '2026-01-01' }, 7)).toBeNull();
  });

  it('refuses a backwards or overlong period and keeps the default', () => {
    expect(
      resolvePeriod('range', { from: '2026-05-01', to: '2026-04-01' }, '2026-06-01', 7, 'sales')
        .problem,
    ).toMatch(/after the end/);
    expect(
      resolvePeriod('range', { from: '2010-01-01', to: '2026-04-01' }, '2026-06-01', 7, 'sales')
        .problem,
    ).toMatch(/five years/);
  });
});

describe('comparing with the previous cycle', () => {
  it('works out money changes in exact cents', () => {
    expect(changeOf('money', '0.30', '0.10')).toEqual({ change: '0.20', percent: 200 });
    expect(changeOf('money', '100.00', null)).toEqual({ change: '100.00', percent: null });
  });

  it('adds Previous and Change columns and keeps lines that stopped', () => {
    const before = doc({
      sections: [
        {
          ...doc({}).sections[0]!,
          rows: [
            { key: 'sales', cells: ['Sales', '800.00'] },
            { key: 'grant', cells: ['Grant', '200.00'] },
            { key: 'total', cells: ['Total income', '1000.00'], style: 'total' },
          ],
        },
      ],
    });
    const merged = withComparison(doc({}), before, 'October');
    const section = merged.sections[0]!;
    expect(section.columns.map((column) => column.label)).toEqual([
      'Account',
      'Amount',
      'Previous',
      'Change',
    ]);
    expect(section.rows.find((row) => row.key === 'sales')?.cells).toEqual([
      'Sales',
      '1000.00',
      '800.00',
      '200.00',
    ]);
    // A line only in the earlier period shows with nothing now, before the total.
    const grant = section.rows.findIndex((row) => row.key === 'grant');
    expect(section.rows[grant]?.cells).toEqual(['Grant', '0.00', '200.00', '-200.00']);
    expect(grant).toBeLessThan(section.rows.findIndex((row) => row.key === 'total'));
    expect(merged.comparedWith?.label).toBe('October');

    const summary = comparisonSummary(merged, before);
    expect(summary.metrics[0]).toMatchObject({
      current: '1500.00',
      previous: '1500.00',
      change: '0.00',
    });
    expect(summary.movers[0]).toMatchObject({ label: 'Other income', change: '500.00' });
  });
});

describe('files and MeroAI data', () => {
  it('writes the CSV with figures as numbers', () => {
    const rows = documentToCsvRows(doc({}));
    expect(rows[0]).toEqual(['Profit and Loss']);
    expect(rows).toContainEqual(['Sales', 1000]);
    expect(rows).toContainEqual(['Total income', 1500]);
  });

  it('hands MeroAI the figures without links and within a row budget', () => {
    const data = documentForModel(doc({}), 2);
    expect(JSON.stringify(data)).not.toContain('/books/accounts');
    expect(data.sections[0]?.rows).toHaveLength(2);
    expect(data.rowsLeftOut).toBe(1);
  });

  it('formats money exactly, with two decimals', () => {
    expect(formatMoneyExact('1234567.5', 'AUD')).toBe('$1,234,567.50');
    expect(formatMoneyExact('-0.05', 'AUD')).toBe('-$0.05');
    expect(formatCell('percent', 12.5, 'AUD')).toBe('12.5%');
    expect(formatCell('date', '2026-03-01', 'AUD')).toMatch(/2026/);
    expect(formatCell('money', null, 'AUD')).toBe('—');
  });
});
