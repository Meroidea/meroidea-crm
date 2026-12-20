import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { WebFormsEditor } from '@/modules/crm-config/components/forms-and-roles';
import { getWebForms } from '@/modules/crm-config/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';
import { serverEnv } from '@/server/env';

const SECTION = settingsSection('forms');
export const metadata: Metadata = { title: SECTION.title };

export default async function WebFormsSettingsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const forms = await getWebForms(ctx);

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="Build your own enquiry forms: choose the questions, add your own, preview them and publish. Every answer lands on a new lead with its source and web tracking (UTM). Share the link or embed it on your website."
      />
      <Card>
        <CardContent>
          <WebFormsEditor forms={forms} appUrl={serverEnv().APP_URL} />
        </CardContent>
      </Card>
    </>
  );
}
