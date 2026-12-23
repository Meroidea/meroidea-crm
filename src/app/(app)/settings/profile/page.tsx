import { KeyRound } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Avatar } from '@/components/data/avatar';
import { PageHeader } from '@/components/data/page-header';
import { Button } from '@/components/ui/button';
import { formatCalendarDate } from '@/lib/format';
import { MyDetailsForm } from '@/modules/profile/components/my-details-form';
import { getMyProfile } from '@/modules/profile/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('profile');
export const metadata: Metadata = { title: SECTION.title };

export default async function MyDetailsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const profile = await getMyProfile(ctx);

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
        <MyDetailsForm fullName={profile.fullName} email={profile.email} phone={profile.phone} />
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
            Choose a new one at any time. You stay signed in on this device.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/set-password">
            <KeyRound aria-hidden /> Change password
          </Link>
        </Button>
      </section>
    </>
  );
}
