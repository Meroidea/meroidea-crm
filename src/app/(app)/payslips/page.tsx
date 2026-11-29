import { Wallet } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { myLeaveBalances } from '@/modules/payroll/leave-service';
import { listMyPayslips } from '@/modules/payroll/queries';
import { formatWorked } from '@/modules/payroll/types';
import { notFound } from 'next/navigation';

import { hasFeature, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'My payslips' };

export default async function MyPayslipsPage() {
  const ctx = await requireTenantContext();
  if (!hasFeature(ctx, 'payroll')) notFound();
  const [payslips, leave] = await Promise.all([listMyPayslips(ctx), myLeaveBalances(ctx)]);

  return (
    <div className="flex w-full max-w-3xl flex-col gap-5">
      <PageHeader
        title="My payslips"
        description="Your pay for each period, once it has been released."
      />
      {leave && (
        <dl className="grid grid-cols-3 gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Annual leave</dt>
            <dd className="font-semibold tabular-nums">{Number(leave.annual).toFixed(2)} h</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Personal leave</dt>
            <dd className="font-semibold tabular-nums">{Number(leave.personal).toFixed(2)} h</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Long service leave</dt>
            <dd className="font-semibold tabular-nums">
              {Number(leave.long_service).toFixed(2)} h
            </dd>
          </div>
        </dl>
      )}
      <Card>
        <CardContent>
          {payslips.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title="No payslips yet"
              description="A payslip appears here after each pay period is authorised and released."
            />
          ) : (
            <ul className="divide-y">
              {payslips.map((payslip) => (
                <li key={payslip.id}>
                  <Link
                    href={`/payslips/${payslip.id}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 transition-colors hover:bg-muted/50"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {formatCalendarDate(payslip.periodStart)} to{' '}
                        {formatCalendarDate(payslip.periodEnd)}
                      </span>
                      <span className="block text-sm text-muted-foreground">
                        {formatWorked(payslip.minutes)} · paid{' '}
                        {formatCalendarDate(payslip.paymentDate)}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold tabular-nums" data-sensitive>
                        {formatMoney(payslip.net, payslip.currency)}
                      </span>
                      <span className="block text-xs text-muted-foreground">net</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
