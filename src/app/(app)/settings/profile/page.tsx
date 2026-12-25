import { KeyRound } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Avatar } from '@/components/data/avatar';
import { PageHeader } from '@/components/data/page-header';
import { Button } from '@/components/ui/button';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { MyPayRatesCard } from '@/modules/hiring/components/my-pay-rates';
import { getMyPayRates } from '@/modules/hiring/award-level-service';
import { TwoStepSettings } from '@/modules/auth/components/two-step';
import { MyDetailsForm } from '@/modules/profile/components/my-details-form';
import { getMyProfile } from '@/modules/profile/queries';
import { OWN_CATEGORIES } from '@/modules/staff-files/catalog';
import { DocumentList } from '@/modules/staff-files/components/document-list';
import { listMyStaffDocuments } from '@/modules/staff-files/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';
import { isPlatformOwnerEmail } from '@/server/platform-owners';
import { getSignedIn } from '@/server/session';

const SECTION = settingsSection('profile');
export const metadata: Metadata = { title: SECTION.title };

export default async function MyDetailsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const [profile, documents, payRates, signedIn] = await Promise.all([
    getMyProfile(ctx),
    listMyStaffDocuments(ctx),
    getMyPayRates(ctx),
    getSignedIn(),
  ]);

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="How you appear to your colleagues, and how you sign in."
      />

      <section className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-5">
        <Avatar name={profile.fullName} className="size-14 text-lg" />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{profile.fullName}</p>
          <p className="truncate text-sm text-muted-foreground">
            {profile.roleName}, {profile.businessName}
          </p>
        </div>
      </section>

      <section aria-labelledby="details-heading" className="rounded-xl border bg-card p-5">
        <h2 id="details-heading" className="mb-4 text-base font-semibold">
          Personal details
        </h2>
        <MyDetailsForm
          fullName={profile.fullName}
          email={profile.email}
          phone={profile.phone}
          fixed={profile.detailsFixed}
        />
        {profile.dateOfBirth && (
          <p className="mt-4 text-sm text-muted-foreground">
            Date of birth: <span data-sensitive>{formatCalendarDate(profile.dateOfBirth)}</span>.
            Only you see it here. Contact Meroidea if it’s wrong.
          </p>
        )}
      </section>

      <section
        aria-labelledby="security-heading"
        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5"
      >
        <div>
          <h2 id="security-heading" className="text-base font-semibold">
            Password
          </h2>
          <p className="text-sm text-muted-foreground">
            Choose a new one at any time. You stay signed in here and are signed out everywhere
            else.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/set-password">
            <KeyRound aria-hidden /> Change password
          </Link>
        </Button>
      </section>

      <TwoStepSettings
        devices={(signedIn?.user.factors ?? [])
          .filter((factor) => factor.status === 'verified')
          .map((factor) => ({ id: factor.id, name: factor.friendly_name || 'Device' }))}
        required={isPlatformOwnerEmail(ctx.email)}
      />

      {payRates && <MyPayRatesCard rates={payRates} businessName={profile.businessName} />}

      {documents && (
        <section
          id="staff-documents"
          aria-labelledby="documents-heading"
          className="flex scroll-mt-20 flex-col gap-4 rounded-xl border bg-card p-5"
        >
          <div>
            <h2 id="documents-heading" className="text-base font-semibold">
              My staff documents
            </h2>
            <p className="text-sm text-muted-foreground">
              What {profile.businessName} has on file for you. You are reminded before anything
              expires; send the new one here and an admin will check it.
            </p>
          </div>
          <DocumentList
            employeeId={null}
            documents={documents}
            categories={[...OWN_CATEGORIES, 'contract']}
            today={zonedToday(ctx.tenant.timezone)}
            timezone={ctx.tenant.timezone}
            emptyText="Nothing on file yet."
            addLabel="Send a document"
          />
        </section>
      )}
    </>
  );
}
