import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { getSignature } from '@/modules/social/compose-service';
import { SignatureForm } from '@/modules/social/components/signature-form';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

import { loadInboxArea } from '../../social/inbox-area';

const SECTION = settingsSection('signature');
export const metadata: Metadata = { title: SECTION.title };

/** The person's own email signature (ADR-091). */
export default async function SignaturePage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const [area, signature] = await Promise.all([loadInboxArea(ctx, 'email'), getSignature(ctx)]);
  const inbox = area.newEmailFrom[0];
  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="Added below what you write in new emails, replies and forwards."
      />
      {inbox ? (
        <SignatureForm accountId={inbox.id} signature={signature} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Your business needs an email inbox address before signatures can be used.
        </p>
      )}
    </>
  );
}
