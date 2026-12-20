import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { absoluteFrontDoorUrl, getWorkspaceBrand } from '@/modules/settings/branding';
import { BrandingForm } from '@/modules/settings/components/branding-form';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('branding');
export const metadata: Metadata = { title: SECTION.title };

export default async function BrandingPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const brand = await getWorkspaceBrand(ctx);

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="Your logo and colour on your workspace, your team’s sign-in page and the emails your team receives."
      />
      <Card>
        <CardContent className="pt-6">
          <BrandingForm
            name={ctx.tenant.name}
            slug={ctx.tenant.slug}
            logoVersion={brand.logoVersion}
            color={brand.color}
            signInUrl={absoluteFrontDoorUrl(ctx.tenant.slug)}
          />
        </CardContent>
      </Card>
    </>
  );
}
