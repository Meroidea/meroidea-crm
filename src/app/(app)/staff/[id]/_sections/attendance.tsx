import Link from 'next/link';

import { StackedTable } from '@/components/data/stacked-table';
import { Badge } from '@/components/ui/badge';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { getStaffAttendance } from '@/modules/hiring/profile-queries';
import type { WorkPeriod } from '@/modules/hiring/work-periods';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { formatHours } from '@/modules/roster/hours';
import { teamTone } from '@/modules/roster/rules';
import type { TenantContext } from '@/server/context';

import { Nothing, Panel } from './parts';

const PERIOD_STATUS: Record<WorkPeriod['status'], string> = {
  running: 'Clocked in now',
  paid: 'Paid',
  waiting: 'To approve',
  approved: 'Approved',
  open: 'In progress',
  none: 'No time recorded',
};
const ENTRY_STATUS = { pending: 'To approve', approved: 'Approved', rejected: 'Rejected' } as const;
const SOURCE = { clock: 'Clocked', manual: 'Typed in', roster: 'From the roster' } as const;
const SHOWN = 30;

export async function AttendanceSection({
  ctx,
  employee,
  displayName,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  displayName: string;
}) {
  if (!employee.userId) {
    return (
      <Nothing>
        Shifts and time are kept against a login, and {displayName} does not have one yet. Give them
        one under Personal details.
      </Nothing>
    );
  }
  const { periods, upcoming, clockIns, seesPay } = await getStaffAttendance(ctx, {
    employeeId: employee.id,
    userId: employee.userId,
  });
  const currency = employee.contract?.currency ?? ctx.tenant.currency;
  if (!periods && !upcoming) {
    return (
      <Nothing>
        Rosters and timesheets are not switched on here, or your access level does not include
        everyone’s.
      </Nothing>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {periods && (
        <Panel title="Timesheets" description="The last 12 weeks, by pay period.">
          {periods.length === 0 ? (
            <Nothing>No shifts or time in the last 12 weeks.</Nothing>
          ) : (
            <StackedTable
              caption={`Timesheets for ${displayName}`}
              columns={[
                { label: 'Period' },
                ...(upcoming ? [{ label: 'Rostered', numeric: true }] : []),
                { label: 'Worked', numeric: true },
                { label: 'Approved', numeric: true },
                ...(seesPay ? [{ label: 'Gross pay', numeric: true }] : []),
                { label: 'Status' },
              ]}
              rows={periods.map((period) => ({
                key: period.from,
                cells: [
                  <Link
                    key="period"
                    href={`/timesheets?view=period&date=${period.from}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {formatCalendarDate(period.from)} to {formatCalendarDate(period.to)}
                  </Link>,
                  ...(upcoming ? [formatHours(period.rosteredMinutes)] : []),
                  formatHours(period.workedMinutes),
                  formatHours(period.approvedMinutes),
                  ...(seesPay
                    ? [period.gross ? formatMoney(period.gross, currency) : 'No payslip yet']
                    : []),
                  <Badge
                    key="status"
                    variant="outline"
                    className={
                      period.status === 'waiting'
                        ? 'border-warning-border bg-warning text-warning-text'
                        : undefined
                    }
                  >
                    {PERIOD_STATUS[period.status]}
                    {period.status === 'waiting' && ` (${period.waiting})`}
                  </Badge>,
                ],
              }))}
            />
          )}
        </Panel>
      )}

      {upcoming && (
        <Panel title="Upcoming shifts">
          {upcoming.length === 0 ? (
            <Nothing>Nothing rostered from today on. Add them to a roster and publish it.</Nothing>
          ) : (
            <StackedTable
              caption={`Upcoming shifts for ${displayName}`}
              columns={[
                { label: 'Day' },
                { label: 'Time' },
                { label: 'Hours', numeric: true },
                { label: 'Position' },
              ]}
              rows={upcoming.slice(0, SHOWN).map((shift) => ({
                key: shift.id,
                cells: [
                  <Link
                    key="day"
                    href={`/roster?date=${shift.date}`}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {formatCalendarDate(shift.date)}
                  </Link>,
                  `${shift.start} to ${shift.end}`,
                  formatHours(shift.minutes),
                  <span key="position" className="inline-flex items-center gap-1.5">
                    {shift.position && (
                      <span
                        aria-hidden
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: teamTone(shift.position.color) }}
                      />
                    )}
                    {shift.position?.name ?? 'None'}
                    {shift.draft && <Badge variant="outline">Not published</Badge>}
                  </span>,
                ],
              }))}
            />
          )}
          {upcoming.length > SHOWN && (
            <p className="text-sm text-muted-foreground">
              And {upcoming.length - SHOWN} more, on the roster.
            </p>
          )}
        </Panel>
      )}

      {clockIns && (
        <Panel title="Clock-ins" description="Each stretch of time recorded, newest first.">
          {clockIns.length === 0 ? (
            <Nothing>No time recorded in the last 12 weeks.</Nothing>
          ) : (
            <StackedTable
              caption={`Clock-ins for ${displayName}`}
              columns={[
                { label: 'Day' },
                { label: 'In and out' },
                { label: 'Break', numeric: true },
                { label: 'Hours', numeric: true },
                { label: 'Recorded' },
                { label: 'Status' },
              ]}
              rows={clockIns.slice(0, SHOWN).map((entry) => ({
                key: entry.id,
                cells: [
                  formatCalendarDate(entry.date),
                  entry.end ? `${entry.start} to ${entry.end}` : `${entry.start}, still in`,
                  entry.breakMinutes ? `${entry.breakMinutes} min` : 'None',
                  entry.end ? formatHours(entry.minutes) : '—',
                  SOURCE[entry.source],
                  <Badge key="status" variant="outline">
                    {ENTRY_STATUS[entry.status]}
                  </Badge>,
                ],
              }))}
            />
          )}
          {clockIns.length > SHOWN && (
            <p className="text-sm text-muted-foreground">
              Showing the latest {SHOWN} of {clockIns.length}. The rest are in Timesheets.
            </p>
          )}
        </Panel>
      )}
    </div>
  );
}
