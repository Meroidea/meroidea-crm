'use client';

import { CsvDownload } from '@/components/data/csv-download';

import { recordStpExportAction } from '../actions';

/** One STP report table as CSV; the export is recorded first (ADR-099). */
export function StpCsv({
  yearStart,
  kind,
  fileName,
  rows,
  label,
}: {
  yearStart: string;
  kind: 'payees' | 'pay_events';
  fileName: string;
  rows: Record<string, string | number | null>[];
  label: string;
}) {
  return (
    <CsvDownload
      fileName={fileName}
      rows={rows}
      label={label}
      record={() => recordStpExportAction({ yearStart, kind })}
    />
  );
}
