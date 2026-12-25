import type { Metadata } from 'next';
import { z } from 'zod';

import { FormSteps } from '@/components/forms/form-steps';
import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { listHireLoginRoles } from '@/modules/access/queries';
import { HireForm } from '@/modules/hiring/components/hire-form';
import { getMemberToHire } from '@/modules/hiring/award-level-service';
import { getHiringDefaults } from '@/modules/hiring/hiring-defaults';
import { getApplicant, getOpening } from '@/modules/recruitment/queries';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';
import { isEncryptionConfigured } from '@/server/crypto';
import { isEmailConfigured } from '@/server/email';
import { isFairWorkConfigured } from '@/server/fair-work';

export const metadata: Metadata = { title: 'Hire someone' };

export default async function NewHirePage({ searchParams }: PageProps<'/staff/new'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'employees.manage');

  // Arriving from recruitment: carry the successful applicant's details into the form.
  const params = await searchParams;
  const from = z.object({ applicant: z.uuid() }).safeParse(params);
  const applicant =
    from.success && hasPermission(ctx, 'recruitment.manage')
      ? await getApplicant(ctx, from.data.applicant)
      : null;
  // Arriving from the staff list: a profile for someone who already has a login.
  const forMember = z.object({ member: z.uuid() }).safeParse(params);
  const member = forMember.success ? await getMemberToHire(ctx, forMember.data.member) : null;
  const opening = applicant ? await getOpening(ctx, applicant.jobOpeningId) : null;
  // Only someone who may give logins chooses one here; otherwise none is made on acceptance.
  const loginRoles =
    !member && hasPermission(ctx, 'users.manage') ? await listHireLoginRoles(ctx) : undefined;
  const defaults = await getHiringDefaults(ctx);
  const [firstName = '', ...rest] = (applicant?.fullName ?? member?.name ?? '').trim().split(/\s+/);
  const initial = applicant
    ? {
        firstName,
        lastName: rest.join(' '),
        email: applicant.email,
        phone: applicant.phone ?? '',
        positionTitle: applicant.jobTitle,
        // Recruitment advertises a "contract" job; the hire then decides which kind.
        employmentType:
          opening?.employmentType === 'contract'
            ? ('contractor' as const)
            : (opening?.employmentType ?? ('full_time' as const)),
      }
    : member
      ? { firstName, lastName: rest.join(' '), email: member.email, phone: member.phone ?? '' }
      : undefined;

  const gaps = [
    !isEmailConfigured() &&
      'Email sending is not set up: after sending a contract you will be given a link to pass on yourself.',
    !isFairWorkConfigured() &&
      'The Fair Work pay database is not connected: awards and minimum rates are typed in and not checked.',
    !isEncryptionConfigured() &&
      'No encryption key is set: new hires cannot enter tax, bank and super details yet.',
  ].filter((gap): gap is string => Boolean(gap));

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      <PageHeader
        title={member ? 'Set up a staff profile' : 'Hire someone'}
        description={
          member
            ? `${member.name ?? member.email} already has a login. Add their pay conditions, then send them the contract to accept.`
            : 'Nothing is sent from this page. You review the contract and any warnings next.'
        }
      />
      <FormSteps
        steps={['Fill in their details', 'Review the contract', 'Send it to accept']}
        current={1}
      />
      {gaps.length > 0 && (
        <Notice tone="warning" title="Finish this before you hire">
          <ul className="flex flex-col gap-1">
            {gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </Notice>
      )}
      <Card>
        <CardContent>
          <HireForm
            fairWorkConnected={isFairWorkConfigured()}
            currency={ctx.tenant.currency}
            initial={initial}
            memberId={member?.id}
            loginRoles={loginRoles}
            defaults={defaults}
          />
        </CardContent>
      </Card>
    </div>
  );
}
