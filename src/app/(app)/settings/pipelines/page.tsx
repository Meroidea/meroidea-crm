import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ItemStageAdvanceList,
  PipelineList,
  StageRulesList,
} from '@/modules/crm-config/components/pipelines-editor';
import { getTeams } from '@/modules/crm-config/queries';
import { getCustomFields } from '@/modules/custom-fields/queries';
import { listDocumentTypes } from '@/modules/documents/queries';
import { listActiveMembers } from '@/modules/members/queries';
import { getPipelineConfig, getPipelineSummaries } from '@/modules/pipelines/queries';
import { SectionTabs } from '@/modules/settings/components/section-tabs';
import { LostReasonList } from '@/modules/settings/components/settings-lists';
import { StageEditor } from '@/modules/settings/components/stage-editor';
import { getSettingsLists } from '@/modules/settings/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { hasFeature, requireTenantContext } from '@/server/context';

const SECTION = settingsSection('pipelines');
export const metadata: Metadata = { title: SECTION.title };

export default async function PipelinesSettingsPage({
  searchParams,
}: PageProps<'/settings/pipelines'>) {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const params = await searchParams;
  const view = params.view === 'lost' ? 'lost' : 'stages';
  const labels = ctx.tenant.labels;
  const tabs = [
    { key: 'stages', label: 'Pipelines and stages', href: '/settings/pipelines' },
    { key: 'lost', label: 'Lost reasons', href: '/settings/pipelines?view=lost' },
  ];

  if (view === 'lost') {
    const lists = await getSettingsLists(ctx);
    return (
      <>
        <PageHeader title={SECTION.title} description={SECTION.description} />
        <SectionTabs label="Pipeline settings" current={view} tabs={tabs} />
        <Card>
          <CardHeader>
            <CardTitle>Lost reasons</CardTitle>
            <CardDescription>Asked every time something is marked lost.</CardDescription>
          </CardHeader>
          <CardContent>
            <LostReasonList items={lists.reasons} />
          </CardContent>
        </Card>
      </>
    );
  }

  const [pipelines, itemPipelines, members, teams, customFields, documentTypes] = await Promise.all(
    [
      getPipelineSummaries(ctx),
      getPipelineSummaries(ctx, 'opportunity_item'),
      listActiveMembers(ctx),
      getTeams(ctx),
      getCustomFields(ctx, 'opportunity'),
      hasFeature(ctx, 'checklists') ? listDocumentTypes(ctx) : [],
    ],
  );
  const requested = typeof params.pipeline === 'string' ? params.pipeline : null;
  const selectedId =
    [...pipelines, ...itemPipelines].find((candidate) => candidate.id === requested)?.id ??
    pipelines.find((candidate) => candidate.isDefault)?.id ??
    null;
  const isItemPipeline = itemPipelines.some((candidate) => candidate.id === selectedId);
  const pipeline = selectedId ? await getPipelineConfig(ctx, selectedId, 'any') : null;
  const people = members.map((member) => ({ value: member.userId, label: member.fullName }));
  const teamOptions = teams.map((team) => ({ value: team.id, label: team.name }));
  // Where an item stage can move its opportunity: open and won stages of each active pipeline.
  const advanceTargets = isItemPipeline
    ? await Promise.all(
        pipelines
          .filter((candidate) => candidate.isActive)
          .map(async (candidate) => ({
            pipeline: candidate.name,
            stages: (await getPipelineConfig(ctx, candidate.id)).stages
              .filter((stage) => stage.isActive && stage.category !== 'lost')
              .map((stage) => ({ value: stage.id, label: stage.name })),
          })),
      )
    : [];
  const items = labels.opportunityItem.plural.toLowerCase();
  const deal = labels.opportunity.singular.toLowerCase();

  return (
    <>
      <PageHeader title={SECTION.title} description={SECTION.description} />
      <SectionTabs label="Pipeline settings" current={view} tabs={tabs} />
      <Card>
        <CardHeader>
          <CardTitle>Pipelines</CardTitle>
          <CardDescription>
            One per product line or deal type. Converted leads start in the pipeline set for their
            type, or the default. Choose one to change its stages.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PipelineList
            pipelines={pipelines}
            selectedId={selectedId ?? ''}
            itemPipelines={itemPipelines.map((candidate) => ({
              value: candidate.id,
              label: candidate.name,
            }))}
          />
        </CardContent>
        <CardHeader className="border-t pt-6">
          <CardTitle>Pipelines for {items}</CardTitle>
          <CardDescription>
            When one {deal} holds several {items}, each moves through its own stages here. Rename
            what they are called under Fields and names.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PipelineList
            kind="opportunity_item"
            pipelines={itemPipelines}
            selectedId={selectedId ?? ''}
            addLabel={`Add a pipeline for ${items}`}
            placeholder="e.g. Applications"
          />
        </CardContent>
      </Card>
      {pipeline && (
        <Card>
          <CardHeader>
            <CardTitle>{pipeline.name}: stages</CardTitle>
            <CardDescription>
              Rename and reorder stages, set win probability (drives the weighted forecast) and how
              many days without activity make a deal “stale”. Hidden stages keep their history.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StageEditor stages={pipeline.stages} pipelineId={pipeline.id} />
          </CardContent>
          {isItemPipeline ? (
            <>
              <CardHeader className="border-t pt-6">
                <CardTitle>
                  {pipeline.name}: moving the {deal} forward
                </CardTitle>
                <CardDescription>
                  {labels.opportunityItem.plural} entering a stage can move their {deal} forward:
                  never back, and only through that stage’s own rules.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ItemStageAdvanceList
                  stages={pipeline.stages.filter((stage) => stage.isActive)}
                  targets={advanceTargets}
                  opportunityNoun={deal}
                />
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="border-t pt-6">
                <CardTitle>{pipeline.name}: stage owners and gates</CardTitle>
                <CardDescription>
                  Who is responsible in each stage, what must be filled in or ticked off to move on,
                  and which moves need a manager’s approval.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <StageRulesList
                  stages={pipeline.stages.filter((stage) => stage.isActive)}
                  people={people}
                  teams={teamOptions}
                  customFields={customFields.filter((field) => field.isActive)}
                  documentTypes={documentTypes
                    .filter((type) => !type.pipelineId || type.pipelineId === pipeline.id)
                    .map(({ id, name, isActive }) => ({ id, name, isActive }))}
                />
              </CardContent>
            </>
          )}
        </Card>
      )}
    </>
  );
}
