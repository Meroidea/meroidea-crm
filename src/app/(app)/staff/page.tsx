import { AlertTriangle, UserPlus, Users } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Avatar } from '@/components/data/avatar';
import { EmptyState } from '@/components/data/empty-state';
import { FilterBar } from '@/components/data/filter-bar';
import { PageHeader } from '@/components/data/page-header';
import { StatusCountBar } from '@/components/data/status-count-bar';
import { withParams } from '@/components/data/url';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate } from '@/lib/format';
import { EMPLOYMENT_TYPE_LABELS } from '@/modules/hiring/compliance';
import { DepartmentManager, DepartmentSelect } from '@/modules/hiring/components/department-tools';
import { listPayGaps, type PayGaps } from '@/modules/hiring/award-level-service';
import { listDepartments, listStaff } from '@/modules/hiring/staff-queries';
import { staffFiltersSchema } from '@/modules/hiring/staff-schemas';
import type { ContractStatus, StaffRow } from '@/modules/hiring/types';
import { listStaffFileFlags, type StaffFileFlag } from '@/modules/staff-files/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Staff' };

const STATUS: Record<StaffRow['status'], { label: string; className?: string }> = {
  active: { label: 'Active' },
  pending: {
    label: 'Offer pending',
    className: 'border-warning-border bg-warning text-warning-text',
  },
  ended: { label: 'Ended', className: 'text-muted-foreground' },
};

/** Where an offer stands, for someone who has not started: this is what to act on. */
const OFFER: Record<ContractStatus, string> = {
  draft: 'Contract not sent',
  sent: 'Awaiting acceptance',
  accepted: 'Offer accepted',
  declined: 'Offer declined',
  withdrawn: 'Offer withdrawn',
};

/** Says what is wrong with someone's documents and opens them. Nothing when all is in order. */
function FileFlag({ employeeId, flag }: { employeeId: string; flag: StaffFileFlag | undefined }) {
  if (!flag) return null;
  const words = [
    flag.expired > 0 && `${flag.expired} expired`,
    flag.soon > 0 && `${flag.soon} expiring`,
    flag.toCheck > 0 && `${flag.toCheck} to check`,
  ].filter(Boolean);
  if (words.length === 0) return null;
  return (
    <Badge
      asChild
      variant="outline"
      className={
        flag.expired > 0
          ? 'border-transparent bg-destructive/10 text-destructive-text'
          : 'border-warning-border bg-warning text-warning-text'
      }
    >
      <Link href={`/staff/${employeeId}?section=documents`}>
        <AlertTriangle aria-hidden />
        <span className="sr-only">Documents: </span>
        {words.join(', ')}
      </Link>
    </Badge>
  );
}

/** People whose pay rates can't be shown yet, each linked to what would settle it (ADR-140). */
function PayGapsNotice({ gaps }: { gaps: PayGaps }) {
  const groups = [
    {
      title: 'Confirm their award level',
      people: gaps.withoutLevel.map(({ employeeId, name }) => ({
        key: employeeId,
        name,
        href: `/staff/${employeeId}?section=pay`,
      })),
    },
    {
      title: 'Has a login but no staff profile',
      people: gaps.withoutProfile.map(({ userId, name }) => ({
        key: userId,
        name,
        href: `/staff/new?member=${userId}`,
      })),
    },
  ].filter((group) => group.people.length > 0);
  if (groups.length === 0) return null;
  return (
    <Notice tone="warning" title="Some people’s pay rates aren’t set up yet">
      <div className="flex flex-col gap-2">
        {groups.map((group) => (
          <div key={group.title}>
            <p className="font-medium">{group.title}</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {group.people.map((person) => (
                <li key={person.key}>
                  <Link href={person.href} className="underline underline-offset-2">
                    {person.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Notice>
  );
}

/** Tints cycle through the chart palette so each department keeps a recognisable marker. */
const MARKERS = ['bg-chart-1', 'bg-chart-3', 'bg-chart-4', 'bg-chart-5', 'bg-chart-2'];

export default async function StaffPage({ searchParams }: PageProps<'/staff'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'employees.manage');
  const filters = staffFiltersSchema.parse(await searchParams);
  const [{ rows, counts }, departments, flags, gaps] = await Promise.all([
    listStaff(ctx, filters),
    listDepartments(ctx),
    listStaffFileFlags(ctx),
    listPayGaps(ctx),
  ]);

  const view = filters.view ?? 'current';
  const current = { q: filters.q, department: filters.department, view: filters.view };
  const filtering = Boolean(filters.q || filters.department);
  const items = (
    [
      ['current', 'Current', counts.active + counts.pending, 'primary'],
      ['active', 'Active', counts.active, 'info'],
      ['pending', 'Offer pending', counts.pending, 'chart-3'],
      ['ended', 'Ended', counts.ended, 'muted'],
    ] as const
  ).map(([key, label, count, tone]) => ({
    key,
    label,
    count,
    tone,
    active: view === key,
    href: withParams('/staff', current, { view: key === 'current' ? undefined : key }),
  }));

  const groups = [
    ...departments.map((department, index) => ({
      id: department.id,
      name: department.name,
      marker: MARKERS[index % MARKERS.length] ?? 'bg-chart-1',
      people: rows.filter((row) => row.departmentId === department.id),
    })),
    {
      id: 'none',
      name: departments.length > 0 ? 'Unassigned' : 'Everyone',
      marker: 'bg-muted-foreground/40',
      people: rows.filter(
        (row) => !row.departmentId || !departments.some((d) => d.id === row.departmentId),
      ),
    },
    // While searching or filtering, empty groups are noise; otherwise they show the structure.
  ].filter((group) => group.people.length > 0 || (!filtering && group.id !== 'none'));

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Staff"
        description="Hire people, follow their offers, and manage everyone who works for you."
        actions={
          <>
            <DepartmentManager departments={departments} />
            <Button asChild>
              <Link href="/staff/new">
                <UserPlus aria-hidden /> Hire someone
              </Link>
            </Button>
          </>
        }
      />
      <PayGapsNotice gaps={gaps} />
      <StatusCountBar label="Staff by status" items={items} />
      <FilterBar
        filters={current}
        searchLabel="Search staff"
        selects={[
          {
            name: 'department',
            label: 'Department',
            allLabel: 'All departments',
            options: [
              ...departments.map((department) => ({
                value: department.id,
                label: department.name,
              })),
              { value: 'none', label: 'Unassigned' },
            ],
          },
        ]}
      />

      {rows.length === 0 && groups.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              clearHref={(filtering || view !== 'current') && '/staff'}
              icon={Users}
              title={filtering || view !== 'current' ? 'Nobody matches' : 'No staff yet'}
              description={
                filtering || view !== 'current'
                  ? 'Try a different search, department or status.'
                  : 'Choose “Hire someone”, fill in their details, and Meroidea prepares the contract to send.'
              }
            />
          </CardContent>
        </Card>
      ) : (
        groups.map((group) => (
          <section key={group.id} aria-label={group.name} className="rounded-xl border bg-card">
            <header className="flex items-center gap-2.5 border-b px-4 py-3">
              <span aria-hidden className={`size-2.5 rounded-full ${group.marker}`} />
              <h2 className="font-medium">{group.name}</h2>
              <span className="text-sm text-muted-foreground tabular-nums">
                {group.people.length}
              </span>
            </header>
            {group.people.length === 0 ? (
              <p className="px-4 py-5 text-sm text-muted-foreground">
                Nobody here yet. Use the department picker beside a person to move them in.
              </p>
            ) : (
              <ul className="divide-y">
                {group.people.map((person) => (
                  <li
                    key={person.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
                  >
                    <Link
                      href={`/staff/${person.id}${person.status === 'pending' ? '?section=documents' : ''}`}
                      className="group flex w-full min-w-0 items-center gap-3 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:w-auto sm:flex-1"
                    >
                      <Avatar name={person.displayName} className="size-9 text-xs" />
                      <span className="min-w-0">
                        <span
                          className="block truncate font-medium underline-offset-4 group-hover:underline"
                          data-sensitive
                        >
                          {person.displayName}
                        </span>
                        <span className="block text-sm text-muted-foreground sm:truncate">
                          <span className="tabular-nums">ID {person.employeeNumber}</span>,{' '}
                          {person.positionTitle ?? 'No position yet'}
                          {person.employmentType &&
                            `, ${EMPLOYMENT_TYPE_LABELS[person.employmentType]}`}
                          {person.status === 'pending' &&
                            person.startDate &&
                            `, starts ${formatCalendarDate(person.startDate)}`}
                        </span>
                      </span>
                    </Link>
                    <Badge variant="outline" className={STATUS[person.status].className}>
                      {person.status === 'pending' && person.contractStatus
                        ? OFFER[person.contractStatus]
                        : STATUS[person.status].label}
                    </Badge>
                    <FileFlag employeeId={person.id} flag={flags.get(person.id)} />
                    <DepartmentSelect
                      employeeId={person.id}
                      employeeName={person.displayName}
                      value={person.departmentId}
                      departments={departments}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
    </div>
  );
}
