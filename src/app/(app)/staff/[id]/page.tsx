import {
  AlertTriangle,
  CalendarOff,
  CircleDollarSign,
  Clock,
  FolderOpen,
  Landmark,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Avatar } from '@/components/data/avatar';
import { Badge } from '@/components/ui/badge';
import { zonedToday } from '@/lib/dates';
import { cn } from '@/lib/utils';
import { EmployeeSwitcher } from '@/modules/hiring/components/profile-tools';
import { EMPLOYMENT_TYPE_LABELS } from '@/modules/hiring/compliance';
import { getEmployee } from '@/modules/hiring/queries';
import { employeeIdSchema } from '@/modules/hiring/schemas';
import { listStaff } from '@/modules/hiring/staff-queries';
import { profileParamsSchema, type ProfileSection } from '@/modules/hiring/staff-schemas';
import { staffDocumentState } from '@/modules/staff-files/catalog';
import { listStaffDocuments } from '@/modules/staff-files/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

import { AttendanceSection } from './_sections/attendance';
import { DocumentsSection } from './_sections/documents';
import { LeaveSection } from './_sections/leave';
import { PaySection } from './_sections/pay';
import { PayrollSection } from './_sections/payroll';
import { PersonalSection } from './_sections/personal';

export const metadata: Metadata = { title: 'Staff profile' };

const SECTIONS: { key: ProfileSection; label: string; icon: LucideIcon }[] = [
  { key: 'personal', label: 'Personal details', icon: UserRound },
  { key: 'pay', label: 'Pay conditions', icon: CircleDollarSign },
  { key: 'attendance', label: 'Time & attendance', icon: Clock },
  { key: 'leave', label: 'Leave & availability', icon: CalendarOff },
  { key: 'payroll', label: 'Payroll', icon: Landmark },
  { key: 'documents', label: 'Documents & contracts', icon: FolderOpen },
];

const PERSON_STATUS = {
  active: { label: 'Active', className: undefined },
  pending: {
    label: 'Offer pending',
    className: 'border-warning-border bg-warning text-warning-text',
  },
  ended: { label: 'Ended', className: 'text-muted-foreground' },
} as const;

export default async function StaffProfilePage({ params, searchParams }: PageProps<'/staff/[id]'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'employees.manage');
  const parsed = employeeIdSchema.safeParse(await params);
  const employee = parsed.success ? await getEmployee(ctx, parsed.data.id) : null;
  if (!employee) notFound();

  const query = profileParamsSchema.parse(await searchParams);
  const section = query.section ?? 'personal';
  const tab = query.tab ?? 'contracts';
  const [staff, documents] = await Promise.all([
    listStaff(ctx, { view: 'all' }),
    listStaffDocuments(ctx, employee.id),
  ]);
  const today = zonedToday(ctx.tenant.timezone);
  const { contract } = employee;
  const displayName = employee.preferredName ?? `${employee.firstName} ${employee.lastName}`;
  const status = PERSON_STATUS[employee.status];
  const attention = documents.filter((row) =>
    ['expired', 'soon', 'to_check'].includes(staffDocumentState(row, today).kind),
  ).length;

  return (
    <div className="flex w-full max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
            <Link href="/staff" className="underline-offset-4 hover:underline">
              Staff
            </Link>{' '}
            / <span data-sensitive>{displayName}</span>
          </nav>
          <div className="mt-3 flex items-center gap-4">
            <Avatar name={displayName} className="size-14 text-lg" />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-tight" data-sensitive>
                {displayName}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Badge
                  variant="outline"
                  className="tabular-nums"
                  title="Assigned when hired; it never changes"
                >
                  Employee ID {employee.employeeNumber}
                </Badge>
                <Badge variant="outline" className={status.className}>
                  {status.label}
                </Badge>
                {contract && <Badge variant="secondary">{contract.positionTitle}</Badge>}
                {contract && (
                  <Badge variant="secondary">
                    {EMPLOYMENT_TYPE_LABELS[contract.employmentType]}
                  </Badge>
                )}
                {employee.departmentName && (
                  <Badge variant="secondary">{employee.departmentName}</Badge>
                )}
                {attention > 0 && (
                  <Badge
                    asChild
                    variant="outline"
                    className="border-warning-border bg-warning text-warning-text"
                  >
                    <Link href={`/staff/${employee.id}?section=documents`}>
                      <AlertTriangle aria-hidden />
                      {attention === 1
                        ? '1 document needs attention'
                        : `${attention} documents need attention`}
                    </Link>
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </div>
        <EmployeeSwitcher
          currentId={employee.id}
          section={section === 'documents' ? `documents&tab=${tab}` : section}
          people={staff.rows.map((row) => ({ id: row.id, name: row.displayName }))}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[15rem_1fr]">
        <nav
          aria-label="Profile sections"
          className="grid grid-cols-2 gap-1 rounded-xl border bg-card p-1.5 sm:grid-cols-3 lg:sticky lg:top-20 lg:flex lg:flex-col lg:self-start"
        >
          {SECTIONS.map(({ key, label, icon: Icon }) => (
            <Link
              key={key}
              href={`/staff/${employee.id}?section=${key}`}
              aria-current={section === key ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                section === key
                  ? 'bg-accent font-medium text-accent-foreground'
                  : 'text-foreground/80 hover:bg-muted',
              )}
            >
              <Icon aria-hidden className="size-4 shrink-0" /> {label}
              {key === 'documents' && attention > 0 && (
                <span className="ml-auto flex min-w-5 items-center justify-center rounded-full bg-warning px-1 text-xs font-semibold text-warning-text ring-1 ring-warning-border">
                  {attention}
                  <span className="sr-only"> need attention</span>
                </span>
              )}
            </Link>
          ))}
        </nav>

        <div className="min-w-0 rounded-xl border bg-card p-4 sm:p-6">
          {section === 'personal' && (
            <PersonalSection
              ctx={ctx}
              employee={employee}
              displayName={displayName}
              today={today}
            />
          )}
          {section === 'pay' && <PaySection ctx={ctx} employee={employee} />}
          {section === 'attendance' && (
            <AttendanceSection ctx={ctx} employee={employee} displayName={displayName} />
          )}
          {section === 'leave' && (
            <LeaveSection ctx={ctx} employee={employee} displayName={displayName} />
          )}
          {section === 'payroll' && (
            <PayrollSection ctx={ctx} employee={employee} displayName={displayName} />
          )}
          {section === 'documents' && (
            <DocumentsSection
              ctx={ctx}
              employee={employee}
              displayName={displayName}
              documents={documents}
              tab={tab}
              today={today}
            />
          )}
        </div>
      </div>
    </div>
  );
}
