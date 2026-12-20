import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CustomFieldsEditor, LabelsForm } from '@/modules/crm-config/components/fields-and-labels';
import { getCustomFields } from '@/modules/custom-fields/queries';
import { SectionTabs } from '@/modules/settings/components/section-tabs';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('fields');
export const metadata: Metadata = { title: SECTION.title };

const ENTITIES = ['contact', 'organization', 'opportunity', 'opportunity_item'] as const;

export default async function FieldsSettingsPage({ searchParams }: PageProps<'/settings/fields'>) {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const params = await searchParams;
  const entity = ENTITIES.find((candidate) => candidate === params.entity) ?? 'contact';
  const fields = await getCustomFields(ctx, entity);
  const labels = ctx.tenant.labels;

  return (
    <>
      <PageHeader title={SECTION.title} description={SECTION.description} />
      <Card>
        <CardHeader>
          <CardTitle>Your own fields</CardTitle>
          <CardDescription>
            Add fields to people, organizations and opportunities: text, numbers, dates, picklists,
            checkboxes and more. Switch one off to hide it without losing data.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <SectionTabs
            label="Record type"
            current={entity}
            tabs={ENTITIES.map((key) => ({
              key,
              label: labels[key === 'opportunity_item' ? 'opportunityItem' : key].plural,
              href: `/settings/fields?entity=${key}`,
            }))}
          />
          <CustomFieldsEditor key={entity} entity={entity} fields={fields} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>What you call things</CardTitle>
          <CardDescription>
            Rename records to fit your business, e.g. Opportunity → Deal or Application,
            Organization → Account or Company.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <LabelsForm labels={labels} />
        </CardContent>
      </Card>
    </>
  );
}
