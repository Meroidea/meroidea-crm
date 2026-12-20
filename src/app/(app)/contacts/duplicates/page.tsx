import { CopyCheck } from 'lucide-react';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { Card } from '@/components/ui/card';
import { formatDate } from '@/lib/format';
import { DuplicatePairs, type ReviewPair } from '@/modules/dedup/components/duplicate-pairs';
import { findContactDuplicatePairs } from '@/modules/dedup/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Find duplicates' };

export default async function ContactDuplicatesPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'contacts.merge');
  requirePermission(ctx, 'contacts.edit');
  const labels = ctx.tenant.labels;
  const found = await findContactDuplicatePairs(ctx);
  const pairs: ReviewPair[] = found.map((pair) => {
    const older = pair.first.createdAt <= pair.second.createdAt ? pair.first.id : pair.second.id;
    const side = (contact: typeof pair.first) => ({
      id: contact.id,
      title: contact.name || 'No name',
      href: `/contacts/${contact.id}`,
      lines: [
        contact.email,
        contact.phone,
        contact.companyName,
        contact.ownerName ? `Looked after by ${contact.ownerName}` : 'Not assigned',
      ].filter((line): line is string => Boolean(line)),
      added: formatDate(ctx, contact.createdAt),
      older: contact.id === older,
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
        description={`${labels.contact.plural} that look like the same person: the same email, the same phone, or a very similar name. Choose the record to keep, then merge.`}
      />
      {pairs.length === 0 ? (
        <Card>
          <EmptyState
            icon={CopyCheck}
            title="No duplicates found"
            description={`None of the ${labels.contact.plural.toLowerCase()} you look after look like the same person.`}
          />
        </Card>
      ) : (
        <DuplicatePairs kind="contact" pairs={pairs} />
      )}
    </div>
  );
}
