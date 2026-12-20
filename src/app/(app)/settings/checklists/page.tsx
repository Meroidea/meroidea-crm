import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { DocumentTypesEditor } from '@/modules/documents/components/document-types-editor';
import { listDocumentTypes } from '@/modules/documents/queries';
import { getPipelineSummaries } from '@/modules/pipelines/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('checklists');
export const metadata: Metadata = { title: SECTION.title };

export default async function ChecklistsSettingsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const [types, pipelines] = await Promise.all([listDocumentTypes(ctx), getPipelineSummaries(ctx)]);
  const labels = ctx.tenant.labels;

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description={`What you collect from each ${labels.contact.singular.toLowerCase()}, ${labels.opportunity.singular.toLowerCase()} or ${labels.opportunityItem.singular.toLowerCase()}. Required documents go on the checklist automatically, and one verified once counts everywhere it is needed.`}
      />
      <Card>
        <CardContent>
          <DocumentTypesEditor
            types={types}
            pipelines={pipelines
              .filter((candidate) => candidate.isActive)
              .map((candidate) => ({ id: candidate.id, name: candidate.name }))}
            names={{
              contact: labels.contact.singular,
              opportunity: labels.opportunity.singular,
              item: labels.opportunityItem.singular,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
