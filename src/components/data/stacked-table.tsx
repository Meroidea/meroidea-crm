import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export type StackedColumn = { label: string; numeric?: boolean };

/**
 * A small read-only table that becomes a stack of labelled rows on a phone, so nothing has to be
 * scrolled sideways. The roles are written out because a table laid out as blocks loses its own
 * in some browsers.
 */
export function StackedTable({
  caption,
  columns,
  rows,
}: {
  /** Read out by screen readers; the visible heading is the caller's. */
  caption: string;
  columns: StackedColumn[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <table role="table" className="block w-full text-sm sm:table">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup" className="sr-only sm:not-sr-only sm:table-header-group">
        <tr role="row">
          {columns.map((column) => (
            <th
              key={column.label}
              role="columnheader"
              scope="col"
              className={cn(
                'px-3 py-2 text-left text-xs font-medium text-muted-foreground',
                column.numeric && 'text-right',
              )}
            >
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="flex flex-col gap-2 sm:table-row-group">
        {rows.map((row) => (
          <tr
            key={row.key}
            role="row"
            className="block rounded-lg border px-3 py-1.5 sm:table-row sm:rounded-none sm:border-0 sm:border-t"
          >
            {row.cells.map((cell, index) => (
              <td
                key={columns[index]?.label}
                role="cell"
                className={cn(
                  'flex items-baseline justify-between gap-4 py-1 text-right wrap-anywhere sm:table-cell sm:px-3 sm:py-2.5 sm:text-left sm:align-middle',
                  columns[index]?.numeric && 'tabular-nums sm:text-right',
                )}
              >
                <span aria-hidden className="shrink-0 text-left text-muted-foreground sm:hidden">
                  {columns[index]?.label}
                </span>
                <span className="min-w-0">{cell}</span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
