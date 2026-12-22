import { z } from 'zod';

import { toCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';
import { recordReportAccess } from '@/modules/reports/access-log';
import { documentToCsvRows } from '@/modules/reports/document';
import { generateReport, prepareReport } from '@/modules/reports/generate';
import { reportQuerySchema, periodSlug } from '@/modules/reports/periods';
import { renderReportPdf } from '@/modules/reports/pdf';
import { getTenantContext, hasPermission, workspaceClosedReason } from '@/server/context';

/**
 * A report from the library as a file (ADR-120). Generated again here, as the person, from the
 * address's period and options; logged and audited before the file is handed over. Anything the
 * person may not run answers "not found", like a report that does not exist.
 */

const paramsSchema = z.object({ key: z.string().regex(/^[a-z-]{1,60}$/) });
const formatSchema = z.enum(['pdf', 'csv']);

const notFound = () => new Response('Not found', { status: 404 });

function fileResponse(body: Uint8Array | string, type: string, fileName: string): Response {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(`\uFEFF${body}`) : body;
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': type,
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export async function GET(request: Request, { params }: RouteContext<'/api/reports/[key]'>) {
  const parsed = paramsSchema.safeParse(await params);
  const ctx = await getTenantContext();
  if (
    !parsed.success ||
    !ctx ||
    workspaceClosedReason(ctx) ||
    !hasPermission(ctx, 'reports.export')
  ) {
    return notFound();
  }
  const url = new URL(request.url);
  const format = formatSchema.safeParse(url.searchParams.get('format'));
  if (!format.success) return notFound();
  const query = reportQuerySchema.parse(Object.fromEntries(url.searchParams));

  const prepared = await prepareReport(ctx, parsed.data.key, query).catch(() => null);
  if (!prepared) return notFound();
  if (prepared.blocked || prepared.problem) {
    return new Response(prepared.blocked ?? prepared.problem, { status: 422 });
  }
  const { document } = await generateReport(ctx, prepared, { compare: query.compare === '1' });
  const baseName = `${document.key}-${periodSlug(document.period)}`;

  if (format.data === 'csv') {
    const csv = toCsv(documentToCsvRows(document, formatDateTime(ctx, document.generatedAt)));
    await recordReportAccess(ctx, 'download_csv', document, prepared.options, { format: 'csv' });
    return fileResponse(csv, 'text/csv; charset=utf-8', `${baseName}.csv`);
  }

  const { bytes, rowsLeftOut } = await renderReportPdf(document, {
    generatedAtText: formatDateTime(ctx, document.generatedAt),
  });
  await recordReportAccess(ctx, 'download_pdf', document, prepared.options, {
    format: 'pdf',
    rowsLeftOut,
  });
  return fileResponse(bytes, 'application/pdf', `${baseName}.pdf`);
}
