import { ChevronRight, History } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/data/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { libraryFor } from '@/modules/reports/catalog';
import { hasPermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Reports' };

/**
 * Insight → Reports: the report library (ADR-120). Admin and Manager by default; each person
 * sees only the reports their features and permissions allow.
 */
export default async function ReportsLibraryPage() {
  const ctx = await requireTenantContext();
  // Not found, like any page the person may not open (rules/security.md).
  if (!hasPermission(ctx, 'reports.library')) notFound();
  const library = libraryFor(ctx.tenant.features, (permission) => hasPermission(ctx, permission));

  return (
    <div className="flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        title="Reports"
        description="Choose a report, pick its period and generate it. View it here, download it as PDF or CSV, or ask MeroAI about it. Every report run is kept in a permanent log."
        actions={
          hasPermission(ctx, 'audit.view') ? (
            <Button asChild variant="outline">
              <Link href="/reports/log">
                <History aria-hidden />
                Access log
              </Link>
            </Button>
          ) : null
        }
      />

      {library.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground">
            No reports are available to you yet. Reports appear here when the features they read are
            switched on and your role can see their data (for example, the books for financial
            reports). Ask your Admin if you need one.
          </CardContent>
        </Card>
      ) : (
        library.map((category) => (
          <section
            key={category.key}
            aria-labelledby={`category-${category.key}`}
            className="flex flex-col gap-3"
          >
            <div>
              <h2 id={`category-${category.key}`} className="text-lg font-semibold">
                {category.label}
              </h2>
              <p className="text-sm text-muted-foreground">{category.description}</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {category.reports.map((report) => (
                <li key={report.key}>
                  <Link href={`/reports/${report.key}`} className="group block h-full">
                    <Card className="h-full transition-colors group-hover:border-primary">
                      <CardHeader>
                        <CardTitle className="flex items-center justify-between gap-2 text-base">
                          {report.title}
                          <ChevronRight
                            className="size-4 text-muted-foreground group-hover:text-primary"
                            aria-hidden
                          />
                        </CardTitle>
                        <CardDescription>{report.description}</CardDescription>
                      </CardHeader>
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
