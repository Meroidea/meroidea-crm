import Link from 'next/link';

import { StackedTable } from '@/components/data/stacked-table';
import { Badge } from '@/components/ui/badge';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate } from '@/lib/format';
import { getStaffLeave } from '@/modules/hiring/profile-queries';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { AvailabilityForm } from '@/modules/staff-files/components/availability-form';
import { getAvailability } from '@/modules/staff-files/queries';
import { LEAVE_STATUS_LABELS } from '@/modules/timeoff/schemas';
import type { TenantContext } from '@/server/context';

import { Nothing, Panel } from './parts';

export async function LeaveSection({
  ctx,
  employee,
  displayName,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  displayName: string;
}) {
  const [{ requests, balances }, availability] = await Promise.all([
    getStaffLeave(ctx, { employeeId: employee.id, userId: employee.userId }),
    getAvailability(ctx, employee.id),
  ]);
  const waiting = requests?.filter((request) => request.status === 'pending').length ?? 0;

  return (
    <div className="flex flex-col gap-8">
      {waiting > 0 && (
        <Notice
          tone="warning"
          title={
            waiting === 1 ? 'A leave request to decide' : `${waiting} leave requests to decide`
          }
          action={
            <Link
              href="/time-off?view=team"
              className="text-sm font-medium text-primary underline underline-offset-4"
            >
              Approve or decline in Time off
            </Link>
          }
        />
      )}
      {balances && (
        <Panel title="Leave balances" description="Hours, from the leave recorded in payroll.">
          {balances.recorded ? (
            <dl className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ['Annual leave', balances.annual],
                  ['Personal leave', balances.personal],
                  ['Long service leave', balances.long_service],
                ] as const
              ).map(([label, hours]) => (
                <div key={label} className="rounded-xl border p-4">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-2xl font-semibold tabular-nums">
                    {Number(hours).toFixed(2)}
                    <span className="ml-1 text-sm font-normal text-muted-foreground">hours</span>
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <Nothing>
              No leave recorded yet. It builds up as payslips are released, or an opening balance
              can be added under Payroll, Leave.
            </Nothing>
          )}
        </Panel>
      )}
      <Panel title="Leave requests">
        {requests === null ? (
          <Nothing>
            Time off is not switched on here, or your access level does not include everyone’s.
          </Nothing>
        ) : requests.length === 0 ? (
          <Nothing>
            {employee.userId
              ? 'No leave requested.'
              : 'Leave is requested with a login, and they do not have one yet.'}
          </Nothing>
        ) : (
          <StackedTable
            caption={`Leave requests for ${displayName}`}
            columns={[
              { label: 'Dates' },
              { label: 'Type' },
              { label: 'Days', numeric: true },
              { label: 'Note' },
              { label: 'Status' },
            ]}
            rows={requests.map((request) => ({
              key: request.id,
              cells: [
                request.startsOn === request.endsOn
                  ? formatCalendarDate(request.startsOn)
                  : `${formatCalendarDate(request.startsOn)} to ${formatCalendarDate(request.endsOn)}`,
                request.typeName,
                String(Number(request.days)),
                request.decisionNote ?? request.note ?? '—',
                <Badge
                  key="status"
                  variant="outline"
                  className={
                    request.status === 'pending'
                      ? 'border-warning-border bg-warning text-warning-text'
                      : undefined
                  }
                >
                  {LEAVE_STATUS_LABELS[request.status]}
                </Badge>,
              ],
            }))}
          />
        )}
      </Panel>
      <Panel
        title="Usual availability"
        description="When they can normally work. Check it when you build the roster; the roster does not enforce it."
      >
        <AvailabilityForm
          key={JSON.stringify(availability)}
          employeeId={employee.id}
          days={availability}
        />
      </Panel>
    </div>
  );
}
