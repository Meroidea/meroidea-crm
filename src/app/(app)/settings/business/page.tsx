import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '@/lib/format';
import { readBusinessDetails } from '@/modules/settings/business';
import { BusinessForm } from '@/modules/settings/components/business-form';
import { WorkspaceForm } from '@/modules/settings/components/workspace-form';
import { getAcceptedAgreement } from '@/modules/settings/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('business');
export const metadata: Metadata = { title: SECTION.title };

export default async function BusinessDetailsPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const agreement = await getAcceptedAgreement(ctx);
  const business = readBusinessDetails(ctx.tenant.settings);

  return (
    <>
      <PageHeader title={SECTION.title} description={SECTION.description} />
      <Card>
        <CardHeader>
          <CardTitle>Who you are</CardTitle>
          <CardDescription>
            Recorded by Meroidea when your business was set up. To change these, contact Meroidea.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid max-w-2xl gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
            {(
              [
                ['Business name', ctx.tenant.name],
                ['Legal name', ctx.tenant.legalName ?? 'Same as the business name'],
                [
                  ctx.tenant.country === 'AU' ? 'ABN' : 'Business number',
                  ctx.tenant.businessNumber ?? '—',
                ],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {agreement && (
            <p className="mt-3 text-sm text-muted-foreground">
              {agreement.title} (version {agreement.version}) accepted by {agreement.acceptedName}{' '}
              on {formatDateTime(ctx, agreement.acceptedAt)}.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Contact details</CardTitle>
          <CardDescription>
            Printed on payslips made from now on. Payslips already made keep what they were given.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <BusinessForm
            initial={{
              address: business.address ?? '',
              phone: business.phone ?? '',
              email: business.email ?? '',
              website: business.website ?? '',
              payrollContact: business.payrollContact ?? '',
            }}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Time zone and currency</CardTitle>
          <CardDescription>
            Dates and times are shown in this time zone, and amounts in this currency.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WorkspaceForm
            initial={{
              timezone: ctx.tenant.timezone,
              currency: ctx.tenant.currency,
              country: ctx.tenant.country ?? '',
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
