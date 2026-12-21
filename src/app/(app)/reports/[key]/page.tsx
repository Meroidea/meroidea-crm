import { FileDown, FileSpreadsheet } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PrintButton } from '@/components/data/print-button';
import { Button } from '@/components/ui/button';
import { AppError } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { findReport, categoryLabel } from '@/modules/reports/catalog';
import { recordReportAccess } from '@/modules/reports/access-log';
import { ReportMeroAI } from '@/modules/reports/components/report-meroai';
import { ReportPeriodForm } from '@/modules/reports/components/report-period-form';
import { ReportViewer } from '@/modules/reports/components/report-viewer';
import { generateReport, prepareReport } from '@/modules/reports/generate';
import { periodQuery, previousPeriod, reportQuerySchema } from '@/modules/reports/periods';
import { hasPermission, requireTenantContext } from '@/server/context';

export async function generateMetadata({ params }: PageProps<'/reports/[key]'>): Promise<Metadata> {
  const { key } = await params;
  return { title: findReport(key)?.title ?? 'Report' };
}

/**
 * One report from the library (ADR-120): choose the period, generate, read it here, download it
 * or ask MeroAI. Generating needs `run=1` in the address, so opening the page reads nothing and
 * logs nothing; each generation is kept in the permanent access log.
 */
export default async function ReportPage({ params, searchParams }: PageProps<'/reports/[key]'>) {
  const ctx = await requireTenantContext();
  const { key } = await params;
  const query = reportQuerySchema.parse(await searchParams);

  const prepared = await prepareReport(ctx, key, query).catch((error: unknown) => {
    if (error instanceof AppError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN')) {
      notFound();
    }
    throw error;
  });
  const { report, period, options, problem, blocked } = prepared;
  const compare = query.compare === '1' && previousPeriod(period, prepared.fyStartMonth) !== null;
  const run = query.run === '1' && !problem && !blocked;

  const generated = run ? await generateReport(ctx, prepared, { compare }) : null;
  const document = generated?.document ?? null;
  if (document) await recordReportAccess(ctx, 'view', document, options);

  const fileQuery = new URLSearchParams({
    ...periodQuery(period),
    ...(options.by ? { by: options.by } : {}),
    ...(options.basis ? { basis: options.basis } : {}),
    ...(compare ? { compare: '1' } : {}),
  });
  const canDownload = hasPermission(ctx, 'reports.export');
  const canAsk = hasPermission(ctx, 'ai.use');

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/reports" className="underline-offset-4 hover:underline">
          Reports
        </Link>{' '}
        / {categoryLabel(report.category)} / {report.title}
      </nav>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{report.title}</h1>
          <p className="text-sm text-muted-foreground">
            {document
              ? `${ctx.tenant.legalName ?? ctx.tenant.name} · ${document.periodLabel}${
                  document.comparedWith ? ` · compared with ${document.comparedWith.label}` : ''
                }`
              : report.description}
          </p>
          {document && (
            <p className="text-xs text-muted-foreground">
              Generated {formatDateTime(ctx, document.generatedAt)} by {document.generatedBy}
            </p>
          )}
        </div>
        {document && (
          <div className="no-print flex flex-wrap gap-2">
            <PrintButton label="Print" />
            {canDownload && (
              <>
                <Button asChild variant="outline">
                  <a href={`/api/reports/${report.key}?format=pdf&${fileQuery}`} download>
                    <FileDown aria-hidden />
                    PDF
                  </a>
                </Button>
                <Button asChild variant="outline">
                  <a href={`/api/reports/${report.key}?format=csv&${fileQuery}`} download>
                    <FileSpreadsheet aria-hidden />
                    CSV
                  </a>
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      <ReportPeriodForm
        report={report}
        period={period}
        options={options}
        compare={compare || (query.compare === '1' && !document)}
        today={prepared.today}
        fyStartMonth={prepared.fyStartMonth}
      />

      {blocked && (
        <p
          role="alert"
          className="rounded-lg border border-warning-border bg-warning px-3 py-2 text-sm text-warning-text"
        >
          {blocked}
        </p>
      )}
      {problem && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {problem}
        </p>
      )}

      {document ? (
        <>
          <ReportViewer document={document} />
          {canAsk && (
            <ReportMeroAI
              reportKey={report.key}
              query={{
                ...(period.kind === 'range' ? { from: period.from, to: period.to } : {}),
                ...(period.kind === 'as_at' ? { asAt: period.asAt } : {}),
                ...(period.kind === 'tax_year' || period.kind === 'fbt_year'
                  ? { year: period.year }
                  : {}),
                ...options,
              }}
              compare={compare}
              canCompare={previousPeriod(period, prepared.fyStartMonth) !== null}
            />
          )}
        </>
      ) : (
        !blocked && (
          <p className="text-sm text-muted-foreground">
            Choose the period above and select <strong>Generate report</strong>.
          </p>
        )
      )}
    </div>
  );
}
