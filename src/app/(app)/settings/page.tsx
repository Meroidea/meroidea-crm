import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { PageHeader } from '@/components/data/page-header';
import { SettingsOverview } from '@/modules/settings/components/settings-overview';
import { settingsAccess, settingsMenu } from '@/modules/settings/section-access';
import { requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Settings' };

/** Where the old single Settings page's tabs live now (ADR-119), so saved links keep working. */
const OLD_TABS: Record<string, string> = {
  general: '/settings/business',
  leads: '/settings/leads?view=basics',
  sources: '/settings/leads?view=sources',
  routing: '/settings/leads?view=routing',
  pipeline: '/settings/pipelines',
  lost: '/settings/pipelines?view=lost',
  documents: '/settings/checklists',
  fields: '/settings/fields',
  outreach: '/settings/email-templates',
  forms: '/settings/forms',
  channels: '/settings/channels',
  team: '/settings/team',
  roles: '/settings/roles',
  automations: '/automations',
  webhooks: '/settings/webhooks',
};

function oldTabTarget(params: Record<string, string | string[] | undefined>): string | null {
  const tab = typeof params.tab === 'string' ? params.tab : null;
  const target = tab ? OLD_TABS[tab] : undefined;
  if (!target) return null;
  // Only the two values the old tabs carried, each checked, are passed on.
  if (tab === 'pipeline' && typeof params.pipeline === 'string') {
    return /^[0-9a-f-]{36}$/i.test(params.pipeline)
      ? `${target}?pipeline=${params.pipeline}`
      : target;
  }
  if (tab === 'fields' && typeof params.entity === 'string') {
    return ['contact', 'organization', 'opportunity', 'opportunity_item'].includes(params.entity)
      ? `${target}?entity=${params.entity}`
      : target;
  }
  return target;
}

export default async function SettingsPage({ searchParams }: PageProps<'/settings'>) {
  const ctx = await requireTenantContext();
  const target = oldTabTarget(await searchParams);
  if (target) redirect(target);

  const groups = settingsMenu(ctx).map((group) => ({
    key: group.key,
    title: group.title,
    sections: group.sections.map(({ key, href, title, description }) => ({
      key,
      href,
      title,
      description,
    })),
  }));
  const description = settingsAccess(ctx).isAdmin
    ? 'Set Meroidea up the way your business works. Everything here is in plain words, and nothing needs a developer.'
    : 'Your own details, and the parts of the workspace your role lets you set up.';

  return (
    <>
      <PageHeader title="Settings" description={description} />
      <SettingsOverview groups={groups} />
    </>
  );
}
