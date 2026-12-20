import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { SlaSettingsForm } from '@/modules/helpdesk/components/sla-settings-form';
import { getSlaSettings, helpdeskAssignees } from '@/modules/helpdesk/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('helpdesk');
export const metadata: Metadata = { title: SECTION.title };

/** The business's SLA policy (ADR-069): targets by priority and the hours they count in. */
export default async function ResponseTargetsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const [settings, people] = await Promise.all([getSlaSettings(ctx), helpdeskAssignees(ctx)]);
  const timezones = Intl.supportedValuesOf('timeZone');
  if (!timezones.includes(settings.timezone)) timezones.unshift(settings.timezone);
  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="How quickly tickets should get a first reply and be solved, by priority. Tickets show On track, At risk or Breached against these, and people are told when one is at risk or missed."
      />
      <SlaSettingsForm settings={settings} people={people} timezones={timezones} />
    </>
  );
}
