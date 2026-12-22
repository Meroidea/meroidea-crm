import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SequencesEditor, TemplatesEditor } from '@/modules/crm-config/components/outreach-editor';
import { getEmailTemplates, getSequences } from '@/modules/crm-config/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('email-templates');
export const metadata: Metadata = { title: SECTION.title };

export default async function EmailTemplatesSettingsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const [templates, sequences] = await Promise.all([getEmailTemplates(ctx), getSequences(ctx)]);

  return (
    <>
      <PageHeader title={SECTION.title} description={SECTION.description} />
      <Card>
        <CardHeader>
          <CardTitle>Email templates</CardTitle>
          <CardDescription>
            Reusable emails your team sends from a lead or contact. Replies go straight to the
            sender’s own mailbox.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <TemplatesEditor templates={templates} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Sequences</CardTitle>
          <CardDescription>
            A set of follow-up steps. When you enrol a lead, each step becomes a task on its due day
            for the person handling that lead.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SequencesEditor
            sequences={sequences}
            templates={templates
              .filter((template) => template.isActive)
              .map((template) => ({ value: template.id, label: template.name }))}
          />
        </CardContent>
      </Card>
    </>
  );
}
