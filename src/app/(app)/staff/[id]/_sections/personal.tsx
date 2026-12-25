import type { CSSProperties } from 'react';

import { ageOn } from '@/lib/age';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { Notice } from '@/components/ui/notice';
import { InviteMember } from '@/modules/access/components/team-tools';
import { listRoleOptions, listTwoStepMembers } from '@/modules/access/queries';
import { PersonalDetails } from '@/modules/hiring/components/personal-details';
import {
  EndEmployment,
  FixedDetailsNote,
  RemovePendingHire,
} from '@/modules/hiring/components/profile-tools';
import { StaffAccessTools } from '@/modules/hiring/components/staff-access';
import { getStaffAccess, listStaffPositions } from '@/modules/hiring/profile-queries';
import { listDepartments } from '@/modules/hiring/staff-queries';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { listActiveMembers } from '@/modules/members/queries';
import { LoginLinkSelect } from '@/modules/payroll/components/payroll-tools';
import { teamTone, type TeamColor } from '@/modules/roster/rules';
import { hasPermission, type TenantContext } from '@/server/context';

import { Facts, Panel } from './parts';

const LOGIN_STATUS = {
  active: 'Active',
  invited: 'Invited, password not chosen yet',
  deactivated: 'Switched off',
} as const;

function Position({ name, color }: { name: string; color: TeamColor }) {
  return (
    <span
      style={{ '--tone': teamTone(color) } as CSSProperties}
      className="inline-flex items-center gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--tone)_55%,var(--border))] bg-[color-mix(in_srgb,var(--tone)_10%,var(--card))] px-2 py-0.5 text-xs font-medium"
    >
      <span aria-hidden className="size-2 rounded-full bg-(--tone)" /> {name}
    </span>
  );
}

export async function PersonalSection({
  ctx,
  employee,
  displayName,
  today,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  displayName: string;
  today: string;
}) {
  const manageUsers = hasPermission(ctx, 'users.manage');
  const [departments, members, roles, access, positions] = await Promise.all([
    listDepartments(ctx),
    listActiveMembers(ctx),
    manageUsers ? listRoleOptions(ctx) : [],
    getStaffAccess(ctx, employee.userId),
    listStaffPositions(ctx, employee.userId),
  ]);
  const { contract } = employee;
  const age = employee.dateOfBirth ? ageOn(employee.dateOfBirth, today) : null;
  const emergency = [
    employee.emergencyContactName,
    employee.emergencyContactRelationship,
    employee.emergencyContactPhone,
  ];

  return (
    <div className="flex flex-col gap-8">
      <PersonalDetails
        employee={employee}
        departments={departments}
        today={today}
        minimumUserAge={ctx.tenant.minimumUserAge}
      >
        <div className="flex flex-col gap-6">
          <Facts
            rows={[
              ['Legal name', `${employee.firstName} ${employee.lastName}`],
              ['Preferred name', employee.preferredName],
              [
                'Email',
                <a
                  key="email"
                  href={`mailto:${employee.email}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {employee.email}
                </a>,
              ],
              [
                'Phone',
                employee.phone && (
                  <a
                    href={`tel:${employee.phone.replace(/[^\d+]/g, '')}`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {employee.phone}
                  </a>
                ),
              ],
              [
                'Date of birth',
                employee.dateOfBirth &&
                  `${formatCalendarDate(employee.dateOfBirth)}${age === null ? '' : ` (age ${age})`}`,
              ],
              ['Address', employee.address],
            ]}
          />
          {employee.detailsFixed && <FixedDetailsNote ended={employee.status === 'ended'} />}
          {age !== null && age < ctx.tenant.minimumUserAge && (
            <Notice tone="warning">
              Logins here are for people {ctx.tenant.minimumUserAge} or older, so they can’t sign
              in.
            </Notice>
          )}
          <div>
            <h3 className="font-medium">Emergency contact</h3>
            {emergency.some(Boolean) ? (
              <Facts
                rows={[
                  ['Name', employee.emergencyContactName],
                  ['Relationship', employee.emergencyContactRelationship],
                  [
                    'Phone',
                    employee.emergencyContactPhone && (
                      <a
                        href={`tel:${employee.emergencyContactPhone.replace(/[^\d+]/g, '')}`}
                        className="text-primary underline-offset-4 hover:underline"
                      >
                        {employee.emergencyContactPhone}
                      </a>
                    ),
                  ],
                ]}
              />
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">
                Nobody recorded. Add someone to call if something happens at work.
              </p>
            )}
          </div>
        </div>
      </PersonalDetails>

      <Panel title="Employment">
        <Facts
          rows={[
            ['Employee ID', String(employee.employeeNumber)],
            ['Start date', contract && formatCalendarDate(contract.startDate)],
            [
              'End date',
              employee.endedOn
                ? formatCalendarDate(employee.endedOn)
                : contract?.endDate
                  ? `${formatCalendarDate(contract.endDate)} (contract ends)`
                  : 'None',
            ],
            ['Department', employee.departmentName ?? 'Unassigned'],
            ...(positions
              ? [
                  [
                    'Roster positions',
                    positions.length > 0 ? (
                      <span className="flex flex-wrap justify-end gap-1.5">
                        {positions.map((position) => (
                          <Position key={position.id} {...position} />
                        ))}
                      </span>
                    ) : (
                      'None yet'
                    ),
                  ] as [string, React.ReactNode],
                ]
              : []),
            ...(employee.endReason
              ? [['Reason for leaving', employee.endReason] as [string, string]]
              : []),
          ]}
        />
        {employee.status === 'active' && (
          <div className="flex justify-end">
            <EndEmployment employeeId={employee.id} name={displayName} today={today} />
          </div>
        )}
        {employee.status === 'pending' && contract?.status !== 'sent' && (
          <div className="flex justify-end">
            <RemovePendingHire employeeId={employee.id} name={displayName} />
          </div>
        )}
      </Panel>

      <Panel
        title="Access and permissions"
        description="How they sign in, and what their access level lets them see and do."
      >
        {access ? (
          <>
            <Facts
              rows={[
                ['Signs in with', access.loginEmail],
                ['Login', LOGIN_STATUS[access.status]],
                // Whoever may change it sees it in the list below instead.
                ...(manageUsers ? [] : [['Access level', access.roleName] as [string, string]]),
                [
                  'Last seen',
                  access.lastSeenAt ? formatDateTime(ctx, access.lastSeenAt) : 'Not yet',
                ],
              ]}
            />
            {manageUsers ? (
              <StaffAccessTools
                key={access.userId + access.roleId}
                userId={access.userId}
                name={displayName}
                roleId={access.roleId}
                roles={roles.map(({ id, name }) => ({ id, name }))}
                canSendLink={access.status !== 'deactivated'}
                canResetTwoStep={
                  ctx.roleKey === 'owner' &&
                  access.userId !== ctx.userId &&
                  (await listTwoStepMembers(ctx)).has(access.userId)
                }
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                Someone who manages users can change this or send a password reset link.
              </p>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              No login yet, so they can’t sign in, clock on or see their roster.
            </p>
            {employee.status === 'active' && manageUsers && (
              <InviteMember
                roles={roles}
                employee={{
                  id: employee.id,
                  fullName: `${employee.firstName} ${employee.lastName}`,
                  email: employee.email,
                }}
              />
            )}
          </>
        )}
        <details className="rounded-lg border">
          <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-medium">
            {access ? 'Link to a different login' : 'Link a login they already have'}
          </summary>
          <div className="border-t p-4">
            <LoginLinkSelect employeeId={employee.id} value={employee.userId} members={members} />
          </div>
        </details>
      </Panel>
    </div>
  );
}
