import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/data/page-header';
import { NativeSelect } from '@/components/forms/native-select';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ExpiryBadge, StatusBadge } from '@/modules/documents/components/badges';
import {
  WORKLIST_VIEWS,
  worklistFiltersSchema,
  type WorklistView,
} from '@/modules/documents/schemas';
import { getWorklist } from '@/modules/documents/worklist-queries';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Checklists' };

const VIEW_LABELS: Record<WorklistView, { title: string; empty: string }> = {
  overdue: {
    title: 'Overdue',
    empty: 'Nothing is past its due date. Look at “To collect” to stay ahead.',
  },
  chase: { title: 'To collect', empty: 'Every document you need has been sent in.' },
  verify: {
    title: 'To verify',
    empty: 'You have checked everything. New uploads wait here for you to verify.',
  },
  expiring: { title: 'Expiring', empty: 'Nothing expires in the next 60 days.' },
  expired: {
    title: 'Expired',
    empty: 'Nothing has expired. You will see it under “Expiring” 60 days before it does.',
  },
};

/**
 * Checklists across records (ADR-106): documents to collect, verify and renew, for every record
 * the person can see. Each row opens the record whose checklist it belongs to.
 */
export default async function ChecklistsPage({ searchParams }: PageProps<'/checklists'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'documents.view');
  const params = await searchParams;
  const filters = worklistFiltersSchema.parse({
    view: params.view,
    typeId: params.type,
    cursor: params.cursor,
  });
  const list = await getWorklist(ctx, filters);
  const today = zonedToday(ctx.tenant.timezone);
  const labels = ctx.tenant.labels;
  const query = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged = { view: filters.view, type: filters.typeId, ...changes };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    return `/checklists?${next.toString()}`;
  };

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Checklists"
        description={`Documents to collect, verify and renew across every ${labels.contact.singular.toLowerCase()} and ${labels.opportunity.singular.toLowerCase()} you can see.`}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label="List" className="flex flex-wrap gap-1 rounded-lg border bg-card p-0.5">
          {WORKLIST_VIEWS.map((view) => (
            <Link
              key={view}
              href={query({ view, cursor: undefined })}
              aria-current={filters.view === view ? 'page' : undefined}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm',
                filters.view === view
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {VIEW_LABELS[view].title}{' '}
              <span className="tabular-nums opacity-80">{list.counts[view]}</span>
            </Link>
          ))}
        </nav>
        <form action="/checklists" className="flex items-center gap-2">
          <input type="hidden" name="view" value={filters.view} />
          <NativeSelect
            name="type"
            aria-label="Document type"
            defaultValue={filters.typeId ?? ''}
            className="min-w-44"
          >
            <option value="">Every document</option>
            {list.types.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </NativeSelect>
          <Button type="submit" variant="outline" size="sm">
            Show
          </Button>
        </form>
      </div>

      <Card>
        <CardContent className="px-0">
          {list.rows.length === 0 ? (
            <p className="px-6 py-4 text-sm text-muted-foreground">
              {VIEW_LABELS[filters.view].empty}
            </p>
          ) : (
            <ul className="divide-y">
              {list.rows.map((row) => {
                const href = row.opportunityId
                  ? `/opportunities/${row.opportunityId}`
                  : `/contacts/${row.contactId}`;
                const forWhat = row.itemTitle
                  ? `${row.opportunityName ?? ''}, ${row.itemTitle}`
                  : (row.opportunityName ?? 'Their own documents');
                return (
                  <li key={row.id}>
                    <Link
                      href={href}
                      className="flex flex-col gap-1 px-6 py-3 hover:bg-muted/50 sm:flex-row sm:items-center sm:gap-4"
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{row.typeName}</span>
                          <StatusBadge status={row.status} />
                          {(filters.view === 'expiring' || filters.view === 'expired') && (
                            <ExpiryBadge expiresOn={row.expiresOn} today={today} />
                          )}
                        </span>
                        <span className="truncate text-xs text-muted-foreground">
                          {row.contactName}, {forWhat}
                        </span>
                      </span>
                      <span className="flex shrink-0 gap-3 text-xs text-muted-foreground sm:flex-col sm:items-end sm:gap-0">
                        {row.dueDate &&
                          (filters.view === 'overdue' || filters.view === 'chase') && (
                            <span
                              className={cn(
                                row.dueDate < today && 'font-medium text-destructive-text',
                              )}
                            >
                              Due {formatCalendarDate(row.dueDate)}
                            </span>
                          )}
                        <span>{row.ownerName ?? 'No owner'}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {(filters.cursor || list.nextCursor) && (
        <div className="flex justify-between">
          {filters.cursor ? (
            <Button asChild variant="ghost" size="sm">
              <Link href={query({ cursor: undefined })}>Back to the start</Link>
            </Button>
          ) : (
            <span />
          )}
          {list.nextCursor && (
            <Button asChild variant="outline" size="sm">
              <Link href={query({ cursor: list.nextCursor })}>Next 50</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
