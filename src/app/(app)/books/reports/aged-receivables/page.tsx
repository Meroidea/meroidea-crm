import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import {
  AgeByField,
  agedExportRows,
  AgedReportTable,
} from '@/modules/books/components/aged-report';
import { ReportExport } from '@/modules/books/components/books-tools';
import { DateRangeForm, ReportHeader } from '@/modules/books/components/report-parts';
import { getBooksSettings } from '@/modules/books/queries';
import { agedReceivables } from '@/modules/books/report-queries';
import { reportParamsSchema } from '@/modules/books/schemas';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Aged Receivables' };

export default async function AgedReceivablesPage({
  searchParams,
}: PageProps<'/books/reports/aged-receivables'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  if (!(await getBooksSettings(ctx))) redirect('/books');
  const params = reportParamsSchema.parse(await searchParams);
  const asAt = params.to ?? zonedToday(ctx.tenant.timezone);
  const by = params.by ?? 'due';
  const report = await agedReceivables(ctx, asAt, by);
  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <ReportHeader
        title="Aged Receivables"
        subtitle={`${ctx.tenant.legalName ?? ctx.tenant.name} · as at ${formatCalendarDate(asAt)}`}
        actions={
          hasPermission(ctx, 'books.export') && (
            <ReportExport
              report={{ report: 'aged-receivables', to: asAt }}
              fileName={`aged-receivables-${asAt}.csv`}
              rows={agedExportRows(report)}
            />
          )
        }
      />
      <DateRangeForm to={asAt} single>
        <AgeByField by={by} documentWord="Invoice" />
      </DateRangeForm>
      <AgedReportTable report={report} currency={ctx.tenant.currency} kind="receivables" />
    </div>
  );
}
