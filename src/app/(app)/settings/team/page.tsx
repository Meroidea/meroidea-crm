import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { getSeatUsage } from '@/modules/access/seats';
import { TeamTable } from '@/modules/settings/components/team-table';
import { getSettingsLists } from '@/modules/settings/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('team');
export const metadata: Metadata = { title: SECTION.title };

export default async function TeamPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const [lists, seats] = await Promise.all([getSettingsLists(ctx), getSeatUsage(ctx)]);

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description={
          <>
            People who can sign in and what their role lets them do. Each person chooses their own
            password from a one-time link.
            {seats.limit !== null && (
              <>
                {' '}
                <span className="font-medium text-foreground">
                  {seats.used} of {seats.limit} seats used.
                </span>
              </>
            )}
          </>
        }
      />
      <Card>
        <CardContent className="pt-6">
          <TeamTable
            members={lists.members}
            roles={lists.roles}
            canManage
            currentUserId={ctx.userId}
          />
        </CardContent>
      </Card>
    </>
  );
}
