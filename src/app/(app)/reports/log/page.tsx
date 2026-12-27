import { ScrollText } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EmptyState } from '@/components/data/empty-state';
import { ListPagination } from '@/components/data/list-pagination';
import { PageHeader } from '@/components/data/page-header';
import { NativeSelect } from '@/components/forms/native-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { formatDateTime } from '@/lib/format';
import {
  ACCESS_ACTION_LABELS,
  getReportLogFacets,
  listReportAccess,
  reportLogFiltersSchema,
} from '@/modules/reports/access-log';
import { categoryLabel, findReport } from '@/modules/reports/catalog';
import { REPORT_ACCESS_ACTIONS } from '@/db/schema';
import { hasPermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Report access log' };

const OPTION_LABELS: Record<string, string> = {
  by: 'Aged by',
  basis: 'Basis',
  compare: 'Compared with previous cycle',
};

/** What was chosen besides the period, in words. */
function details(parameters: Record<string, string>): string[] {
  return Object.entries(parameters)
    .filter(([name]) => name in OPTION_LABELS)
    .map(([name, value]) =>
      name === 'compare' ? OPTION_LABELS[name]! : `${OPTION_LABELS[name]}: ${value}`,
    );
}

/**
 * The permanent record of every report generated, downloaded or discussed with MeroAI (ADR-120).
 * The business's Admin only (audit.view), in the database as well.
 */
export default async function ReportLogPage({ searchParams }: PageProps<'/reports/log'>) {
  const ctx = await requireTenantContext();
  // Not found, like any page the person may not open (rules/security.md).
  if (!hasPermission(ctx, 'audit.view')) notFound();
  const filters = reportLogFiltersSchema.parse(await searchParams);
  const [{ entries, nextCursor }, facets] = await Promise.all([
    listReportAccess(ctx, filters),
    getReportLogFacets(ctx),
  ]);
  const current = {
    from: filters.from,
    to: filters.to,
    person: filters.person,
    report: filters.report,
    action: filters.action,
  };
  const filtered = Object.values(current).some(Boolean);

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <Link href="/reports" className="underline-offset-4 hover:underline">
          Reports
        </Link>{' '}
        / Access log
      </nav>
      <PageHeader
        title="Report access log"
        description="Every report generated, downloaded or discussed with MeroAI: when, by whom, which report and period. Entries are permanent and cannot be edited or removed. What people ask MeroAI is never stored."
      />

      <form
        method="get"
        role="search"
        aria-label="Filter the report access log"
        className="flex flex-wrap items-end gap-2"
      >
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          From
          <Input type="date" name="from" defaultValue={filters.from ?? ''} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          To
          <Input type="date" name="to" defaultValue={filters.to ?? ''} />
        </label>
        <NativeSelect
          name="person"
          aria-label="Person"
          defaultValue={filters.person ?? ''}
          className="w-full sm:w-auto sm:min-w-40"
        >
          <option value="">Everyone</option>
          {facets.people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          name="report"
          aria-label="Report"
          defaultValue={filters.report ?? ''}
          className="w-full sm:w-auto sm:min-w-40"
        >
          <option value="">All reports</option>
          {facets.reports.map((report) => (
            <option key={report.key} value={report.key}>
              {report.title}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          name="action"
          aria-label="Action"
          defaultValue={filters.action ?? ''}
          className="w-full sm:w-auto sm:min-w-40"
        >
          <option value="">All actions</option>
          {REPORT_ACCESS_ACTIONS.map((action) => (
            <option key={action} value={action}>
              {ACCESS_ACTION_LABELS[action]}
            </option>
          ))}
        </NativeSelect>
        <Button type="submit" variant="outline">
          Filter
        </Button>
        {filtered && (
          <Button asChild variant="ghost">
            <Link href="/reports/log">Clear</Link>
          </Button>
        )}
      </form>

      <Card className="gap-0 py-0">
        {entries.length === 0 ? (
          <CardContent>
            <EmptyState
              clearHref={filtered && '/reports/log'}
              icon={ScrollText}
              title={filtered ? 'Nothing matches' : 'No reports run yet'}
              description={
                filtered
                  ? 'Try other dates, another person, report or action.'
                  : 'Each report someone generates, downloads or asks MeroAI about appears here.'
              }
            />
          </CardContent>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="px-4 py-2 font-medium">
                    When
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Person
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Action
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Report
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Period
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Rows
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const report = findReport(entry.reportKey);
                  const extra = details(entry.parameters);
                  return (
                    <tr key={entry.id} className="border-b align-top last:border-b-0">
                      <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                        <time dateTime={entry.createdAt.toISOString()}>
                          {formatDateTime(ctx, entry.createdAt)}
                        </time>
                      </td>
                      <td className="px-4 py-2">
                        <div className="font-medium">{entry.userName}</div>
                        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                          {entry.roleName}
                          {entry.isSupport && <Badge variant="outline">Platform support</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant="secondary">{ACCESS_ACTION_LABELS[entry.action]}</Badge>
                      </td>
                      <td className="px-4 py-2">
                        <div className="font-medium">{entry.reportTitle}</div>
                        <div className="text-xs text-muted-foreground">
                          {report ? categoryLabel(report.category) : entry.category}
                        </div>
                      </td>
                      <td className="px-4 py-2">
                        <div>{entry.periodLabel}</div>
                        {extra.length > 0 && (
                          <div className="text-xs text-muted-foreground">{extra.join(', ')}</div>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {entry.rowCount.toLocaleString('en-AU')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ListPagination
          pathname="/reports/log"
          filters={{ ...current, cursor: filters.cursor }}
          nextCursor={nextCursor}
          shown={entries.length}
        />
      </Card>
    </div>
  );
}
