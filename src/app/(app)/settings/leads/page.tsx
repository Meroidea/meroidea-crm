import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CrmSettingsForm } from '@/modules/crm-config/components/crm-settings-form';
import {
  ReasonsEditor,
  SourcesEditor,
  StatusesEditor,
} from '@/modules/crm-config/components/lead-lists-editor';
import { RoutingEditor } from '@/modules/crm-config/components/routing-editor';
import { getRoutingRules, getTeams } from '@/modules/crm-config/queries';
import { getCustomFields } from '@/modules/custom-fields/queries';
import { getLeadConfig } from '@/modules/leads/config';
import { listActiveMembers } from '@/modules/members/queries';
import { SectionTabs } from '@/modules/settings/components/section-tabs';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { hasFeature, requireTenantContext } from '@/server/context';

const SECTION = settingsSection('leads');
export const metadata: Metadata = { title: SECTION.title };

const VIEWS = [
  { key: 'basics', label: 'How you work leads', leadsOnly: true },
  { key: 'sources', label: 'Sources', leadsOnly: false },
  { key: 'routing', label: 'Who gets new leads', leadsOnly: true },
] as const;

export default async function LeadsSettingsPage({ searchParams }: PageProps<'/settings/leads'>) {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const leadsOn = hasFeature(ctx, 'leads');
  const views = VIEWS.filter((view) => leadsOn || !view.leadsOnly);
  const params = await searchParams;
  const view = views.find((candidate) => candidate.key === params.view)?.key ?? views[0]!.key;

  const [config, customFields, rules, members, teams] = await Promise.all([
    getLeadConfig(ctx),
    view === 'basics' ? getCustomFields(ctx, 'contact') : [],
    view === 'routing' ? getRoutingRules(ctx) : [],
    view === 'routing' ? listActiveMembers(ctx) : [],
    view === 'routing' ? getTeams(ctx) : [],
  ]);

  return (
    <>
      <PageHeader
        title={leadsOn ? SECTION.title : 'Sources'}
        description={
          leadsOn
            ? 'How leads are worked in your business: where they come from, their statuses and reasons, and who gets each new one.'
            : 'Where your people come from. Every record needs a source, and a sub-source when its source has any.'
        }
      />
      <SectionTabs
        label="Leads settings"
        current={view}
        tabs={views.map((candidate) => ({
          key: candidate.key,
          label: candidate.label,
          href: `/settings/leads?view=${candidate.key}`,
        }))}
      />
      {view === 'basics' && (
        <Card>
          <CardHeader>
            <CardTitle>How you work leads</CardTitle>
            <CardDescription>
              B2B, B2C or both; response times; what counts as a complete lead; your picklists.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CrmSettingsForm
              initial={config.settings}
              customFields={customFields.filter((field) => field.isActive)}
            />
          </CardContent>
          <CardHeader className="border-t pt-6">
            <CardTitle>Lead statuses</CardTitle>
            <CardDescription>
              Rename, recolour and reorder them, and add your own working or closing statuses. Those
              marked “used by the workflow” are set by handover and conversion.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StatusesEditor statuses={config.statuses} />
          </CardContent>
          <CardHeader className="border-t pt-6">
            <CardTitle>Disqualification reasons</CardTitle>
            <CardDescription>
              Asked when a lead is closed as not interested or disqualified.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ReasonsEditor
              kind="disqualify"
              reasons={config.reasons.filter((reason) => reason.kind === 'disqualify')}
              placeholder="New reason, e.g. Wrong country"
            />
          </CardContent>
          <CardHeader className="border-t pt-6">
            <CardTitle>Handover rejection reasons</CardTitle>
            <CardDescription>Asked when a sales rep returns a lead to the SDR/BDR.</CardDescription>
          </CardHeader>
          <CardContent>
            <ReasonsEditor
              kind="reject"
              reasons={config.reasons.filter((reason) => reason.kind === 'reject')}
              placeholder="New reason, e.g. Timeline too far out"
            />
          </CardContent>
        </Card>
      )}
      {view === 'sources' && (
        <Card>
          <CardHeader>
            <CardTitle>Sources and sub-sources</CardTitle>
            <CardDescription>
              Every lead needs a source, and a sub-source when its source has any. Switched-off
              entries keep their history and reports.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SourcesEditor sources={config.sources} />
          </CardContent>
        </Card>
      )}
      {view === 'routing' && (
        <Card>
          <CardHeader>
            <CardTitle>Who gets new leads</CardTitle>
            <CardDescription>
              Share new leads, and handovers to sales reps, automatically: in turn or by workload,
              by source, region, industry, size, language or interest.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RoutingEditor
              rules={rules}
              people={members.map((member) => ({ value: member.userId, label: member.fullName }))}
              teams={teams.map((team) => ({ value: team.id, label: team.name }))}
              sources={config.sources.map((source) => ({ value: source.id, label: source.name }))}
              subSources={config.sources.flatMap((source) =>
                source.subSources.map((sub) => ({
                  value: sub.id,
                  label: `${source.name} – ${sub.name}`,
                })),
              )}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
