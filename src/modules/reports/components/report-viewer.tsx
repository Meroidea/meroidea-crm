import { AlertTriangle, Info } from 'lucide-react';
import Link from 'next/link';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

import { centsOf, type ReportDocument, type ReportRow, type ReportSection } from '../document';
import { formatCell, isNegative } from '../format-cell';
import { BarList } from './charts';

/**
 * A generated report as the library shows it (ADR-120): headline figures, then each section as
 * a table, with bars where they help. The PDF and CSV are built from the same document.
 */

/** Rows shown on the page; the downloads carry the rest. */
export const VIEW_ROW_LIMIT = 3000;

function limitRows(sections: ReportSection[]): { sections: ReportSection[]; hidden: number } {
  let left = VIEW_ROW_LIMIT;
  let hidden = 0;
  const shown = sections.map((section) => {
    const rows = section.rows.slice(0, Math.max(0, left));
    hidden += section.rows.length - rows.length;
    left -= rows.length;
    return { ...section, rows };
  });
  return { sections: shown, hidden };
}

const ROW_CLASS: Record<NonNullable<ReportRow['style']>, string> = {
  normal: '',
  heading: 'bg-muted/60 font-medium',
  subtotal: 'font-medium',
  total: 'border-t-2 font-semibold',
};

function chartRows(section: ReportSection, currency: string) {
  if (!section.chart) return [];
  const { label, value } = section.chart;
  const kind = section.columns[value]?.kind ?? 'number';
  return section.rows
    .filter((row) => (row.style ?? 'normal') === 'normal' && !row.indent)
    .slice(0, 12)
    .map((row, index) => {
      const cell = row.cells[value] ?? null;
      const amount = kind === 'money' ? Number(centsOf(cell) ?? 0n) / 100 : Number(cell ?? 0);
      return {
        key: row.key ?? String(index),
        label: String(row.cells[label] ?? ''),
        value: Math.max(0, amount),
        display: formatCell(kind, cell, currency),
      };
    });
}

function SectionTable({ section, currency }: { section: ReportSection; currency: string }) {
  if (section.rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{section.empty ?? 'Nothing to show.'}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-muted-foreground">
            {section.columns.map((column, index) => (
              <th
                key={index}
                scope="col"
                className={cn(
                  'px-2 py-2 font-medium whitespace-nowrap',
                  column.kind === 'text' ? 'text-left' : 'text-right',
                )}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row, rowIndex) => (
            <tr
              key={rowIndex}
              className={cn('border-b last:border-b-0', ROW_CLASS[row.style ?? 'normal'])}
            >
              {row.cells.map((cell, cellIndex) => {
                const kind = section.columns[cellIndex]?.kind ?? 'text';
                const text = formatCell(kind, cell, currency);
                const first = cellIndex === 0;
                return (
                  <td
                    key={cellIndex}
                    className={cn(
                      'px-2 py-1.5 align-top',
                      kind === 'text' ? 'text-left' : 'text-right whitespace-nowrap tabular-nums',
                      first && row.indent && 'pl-6 text-muted-foreground',
                      isNegative(kind, cell) && 'text-destructive',
                    )}
                  >
                    {first && row.href ? (
                      <Link href={row.href} className="underline-offset-4 hover:underline">
                        {text}
                      </Link>
                    ) : (
                      text
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportViewer({ document }: { document: ReportDocument }) {
  const { sections, hidden } = limitRows(document.sections);
  const currency = document.currency;
  return (
    <div className="flex flex-col gap-5">
      {document.warnings.length > 0 && (
        <div className="flex flex-col gap-2">
          {document.warnings.map((warning) => (
            <p
              key={warning}
              role="status"
              className="flex items-start gap-2 rounded-lg border border-warning-border bg-warning px-3 py-2 text-sm text-warning-text"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {warning}
            </p>
          ))}
        </div>
      )}

      {document.metrics.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {document.metrics.map((metric) => (
            <div key={metric.key} className="rounded-lg border bg-card p-3">
              <dt className="text-xs text-muted-foreground">{metric.label}</dt>
              <dd
                className={cn(
                  'mt-1 text-lg font-semibold tabular-nums',
                  isNegative(metric.kind, metric.value) && 'text-destructive',
                )}
              >
                {formatCell(metric.kind, metric.value, currency)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {sections.map((section) => {
        const bars = chartRows(section, currency);
        return (
          <Card key={section.id}>
            {(section.title || section.note) && (
              <CardHeader>
                {section.title && <CardTitle className="text-base">{section.title}</CardTitle>}
                {section.note && <CardDescription>{section.note}</CardDescription>}
              </CardHeader>
            )}
            <CardContent
              className={cn('flex flex-col gap-4', !section.title && !section.note && 'pt-4')}
            >
              {bars.length > 1 && (
                <div className="max-w-xl">
                  <BarList rows={bars} />
                </div>
              )}
              <SectionTable section={section} currency={currency} />
            </CardContent>
          </Card>
        );
      })}

      {(hidden > 0 || document.truncated) && (
        <p className="text-sm text-muted-foreground">
          {hidden > 0 &&
            `${hidden.toLocaleString('en-AU')} more rows are in the CSV download; the page shows the first ${VIEW_ROW_LIMIT.toLocaleString('en-AU')}. `}
          {document.truncated &&
            'This report reached its size limit, so some rows were left out. Choose a shorter period to see every row.'}
        </p>
      )}

      {document.notes.length > 0 && (
        <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
          {document.notes.map((note) => (
            <p key={note} className="flex items-start gap-2">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              {note}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
