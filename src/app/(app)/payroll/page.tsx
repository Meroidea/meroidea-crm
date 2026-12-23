import { Banknote } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { EmptyState } from '@/components/data/empty-state';
import { ListPagination } from '@/components/data/list-pagination';
import { PageHeader } from '@/components/data/page-header';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate } from '@/lib/format';
import { listPayRuns } from '@/modules/payroll/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Payroll' };

const paramsSchema = z.object({ cursor: z.iso.date().optional().catch(undefined) });

export default async function PayrollPage({ searchParams }: PageProps<'/payroll'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'payroll.manage');
  const { cursor } = paramsSchema.parse(await searchParams);
  const { items: runs, nextBefore } = await listPayRuns(ctx, { before: cursor });

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Payroll"
        description="Authorise each roster’s worked hours, add tax, and release payslips to staff."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/payroll/leave">Leave and leave liability</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/payroll/super">Super payments</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/payroll/stp">Single Touch Payroll</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/payroll/payroll-tax">Payroll tax</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/payroll/workers-comp">Workers’ compensation</Link>
            </Button>
          </div>
        }
      />
      <Notice tone="info" title="How pay is worked out" dismissible>
        Gross pay is the sum of each person’s pay lines: under an award with written-down rules, its
        penalty rates, overtime and allowances; otherwise the agreed rate with your weekend and
        public-holiday loadings. Add leave, bonuses, salary sacrifice and deductions on a draft
        payslip. Super is on the earnings marked superable: from 1 July 2026, qualifying earnings,
        counted before salary sacrifice. Tax uses the ATO’s tax tables where the person’s TFN
        declaration is complete; otherwise enter it. Leave accrues when payslips are released.
      </Notice>
      <Card>
        <CardContent>
          {runs.length === 0 ? (
            <EmptyState
              icon={Banknote}
              title="No published rosters yet"
              description="Publish a roster first. Once its week or fortnight has been worked, authorise it here."
            />
          ) : (
            <ul className="divide-y">
              {runs.map((run) => (
                <li key={run.id}>
                  <Link
                    href={`/payroll/${run.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 transition-colors hover:bg-muted/50"
                  >
                    <span className="min-w-0 flex-1 font-medium">
                      {formatCalendarDate(run.startsOn)} to {formatCalendarDate(run.endsOn)}
                    </span>
                    {!run.authorisedAt ? (
                      <Badge
                        variant="outline"
                        className="border-warning-border bg-warning text-warning-text"
                      >
                        Waiting to be authorised
                      </Badge>
                    ) : run.released === run.payslips && run.payslips > 0 ? (
                      <Badge>Released, {run.payslips}</Badge>
                    ) : (
                      <Badge variant="secondary">
                        {run.payslips} draft {run.payslips === 1 ? 'payslip' : 'payslips'}
                      </Badge>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <ListPagination
            pathname="/payroll"
            filters={{ cursor }}
            nextCursor={nextBefore}
            shown={runs.length}
          />
        </CardContent>
      </Card>
    </div>
  );
}
