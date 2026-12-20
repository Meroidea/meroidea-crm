import { CopyCheck } from 'lucide-react';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { Card } from '@/components/ui/card';
import { formatDate } from '@/lib/format';
import { DuplicatePairs, type ReviewPair } from '@/modules/dedup/components/duplicate-pairs';
import { findOrganizationDuplicatePairs } from '@/modules/dedup/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Find duplicates' };

export default async function OrganizationDuplicatesPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'organizations.merge');
  requirePermission(ctx, 'organizations.manage');
  const labels = ctx.tenant.labels;
  const found = await findOrganizationDuplicatePairs(ctx);
  const pairs: ReviewPair[] = found.map((pair) => {
    const older = pair.first.createdAt <= pair.second.createdAt ? pair.first.id : pair.second.id;
    const side = (organization: typeof pair.first) => ({
      id: organization.id,
      title: organization.name,
      href: `/organizations/${organization.id}`,
      lines: [
        organization.website,
        organization.email,
        organization.city,
        `${organization.people} ${organization.people === 1 ? 'person' : 'people'} linked`,
      ].filter((line): line is string => Boolean(line)),
      added: formatDate(ctx, organization.createdAt),
      older: organization.id === older,
    });
    return {
      key: `${pair.first.id}:${pair.second.id}`,
      reasons: pair.reasons,
      sides: [side(pair.first), side(pair.second)],
    };
  });

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Find and merge duplicates"
        description={`${labels.organization.plural} that look like the same one: the same website, the same email, or a very similar name. Choose the one to keep, then merge.`}
      />
      {pairs.length === 0 ? (
        <Card>
          <EmptyState
            icon={CopyCheck}
            title="No duplicates found"
            description={`None of your ${labels.organization.plural.toLowerCase()} look like the same one.`}
          />
        </Card>
      ) : (
        <DuplicatePairs kind="organization" pairs={pairs} />
      )}
    </div>
  );
}
