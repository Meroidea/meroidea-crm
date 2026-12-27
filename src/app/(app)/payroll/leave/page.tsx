import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { PageHeader } from '@/components/data/page-header';
import { PrintButton } from '@/components/data/print-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { LONG_SERVICE_RULES } from '@/modules/payroll/leave';
import { AdjustLeaveForm, LeaveSettingsForm } from '@/modules/payroll/components/leave-tools';
import { leaveLiability } from '@/modules/payroll/leave-service';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Leave and leave liability' };

const params = z.object({ asAt: z.iso.date().optional().catch(undefined) });

const STATUS = {
  entitled: { label: 'Entitled', variant: 'default' },
  pro_rata: { label: 'Pro rata on some terminations', variant: 'secondary' },
  not_yet: { label: 'Not yet', variant: 'outline' },
} as const;

export default async function LeavePage({ searchParams }: PageProps<'/payroll/leave'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'payroll.manage');
  const today = zonedToday(ctx.tenant.timezone);
  const asAt = params.parse(await searchParams).asAt ?? today;
  const liability = await leaveLiability(ctx, asAt);
  const money = (value: string) => formatMoney(value, ctx.tenant.currency);
  const { settings } = liability;

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/payroll" className="underline-offset-4 hover:underline">
          Payroll
        </Link>{' '}
        / Leave
      </nav>
      <PageHeader
        title="Leave and leave liability"
        description={`${ctx.tenant.legalName ?? ctx.tenant.name}, balances as at ${formatCalendarDate(asAt)}`}
        actions={<PrintButton />}
      />
      <form
        method="get"
        className="no-print flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
      >
        <label className="flex flex-col gap-1 text-sm">
          As at
          <input
            type="date"
            name="asAt"
            defaultValue={asAt}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          />
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm text-primary-foreground"
        >
          Show
        </button>
      </form>

      <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Annual leave liability</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(liability.totals.annual)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Long service leave accrued</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {money(liability.totals.longService)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Leave loading</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {Number(settings.leaveLoadingPercent)}%
          </dd>
        </div>
      </dl>
      {liability.unvalued > 0 && (
        <Notice tone="warning" role="status">
          {liability.unvalued} {liability.unvalued === 1 ? 'person has' : 'people have'} leave but
          no accepted contract rate to value it at.
        </Notice>
      )}

      <Card>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-normal">Person</th>
                <th className="py-2 pl-2 text-right font-normal">Rate</th>
                <th className="py-2 pl-2 text-right font-normal">Annual (h)</th>
                <th className="py-2 pl-2 text-right font-normal">Value</th>
                <th className="py-2 pl-2 text-right font-normal">Personal (h)</th>
                <th className="py-2 pl-2 text-right font-normal">Long service (h)</th>
                <th className="py-2 pl-2 text-right font-normal">Value</th>
                <th className="py-2 pl-2 text-left font-normal">Long service</th>
              </tr>
            </thead>
            <tbody>
              {liability.rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-muted-foreground">
                    No one has leave yet. It accrues as payslips are released.
                  </td>
                </tr>
              )}
              {liability.rows.map((row) => (
                <tr key={row.employeeId} className="border-b border-dashed">
                  <td className="py-1.5 pr-3">
                    <Link
                      href={`/staff/${row.employeeId}?section=payroll`}
                      className="underline-offset-4 hover:underline"
                      data-sensitive
                    >
                      {row.name}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {row.yearsOfService !== null
                        ? `${row.yearsOfService} years' service`
                        : 'No start date'}
                    </span>
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums" data-sensitive>
                    {row.hourlyRate ? money(row.hourlyRate) : '—'}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{row.balances.annual}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums" data-sensitive>
                    {money(row.values.annual)}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{row.balances.personal}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">
                    {row.balances.long_service}
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums" data-sensitive>
                    {money(row.values.longService)}
                  </td>
                  <td className="py-1.5 pl-2">
                    {row.longServiceStatus ? (
                      <Badge variant={STATUS[row.longServiceStatus].variant}>
                        {STATUS[row.longServiceStatus].label}
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        Annual leave accrues at {settings.annualLeaveWeeks} weeks a year of ordinary hours (
        {settings.annualLeaveWeeks === 4 ? '1/13' : `${settings.annualLeaveWeeks}/52`} of each
        ordinary hour) and personal leave at 10 days a year (1/26), for full- and part-time staff,
        under the National Employment Standards. Long service leave accrues for everyone, casuals
        included,
        {settings.longServiceState
          ? ` under the ${LONG_SERVICE_RULES[settings.longServiceState].act}`
          : ' once a state is chosen below'}
        ; whether it can be taken depends on years of continuous service. Values are hours at the
        current ordinary rate, with leave loading on annual leave: what it would cost to pay today,
        before super and payroll tax. Personal leave is not paid out on leaving, so it is not
        valued. Long service leave is a long-term benefit your accountant may discount and weight by
        the chance it is taken (AASB 119).
      </p>

      <Card className="no-print">
        <CardContent className="flex flex-col gap-4">
          <h2 className="font-medium">Leave settings</h2>
          <LeaveSettingsForm
            defaults={{
              annualLeaveWeeks: settings.annualLeaveWeeks,
              longServiceState: settings.longServiceState,
              leaveLoadingPercent: settings.leaveLoadingPercent,
            }}
          />
        </CardContent>
      </Card>
      <Card className="no-print">
        <CardContent className="flex flex-col gap-4">
          <div className="space-y-1">
            <h2 className="font-medium">Opening balances and corrections</h2>
            <p className="text-sm text-muted-foreground">
              Bring over balances from your old payroll, or correct one. Each is kept with its
              reason.
            </p>
          </div>
          <AdjustLeaveForm
            people={liability.rows.map((row) => ({ id: row.employeeId, name: row.name }))}
            today={today}
          />
        </CardContent>
      </Card>
    </div>
  );
}
