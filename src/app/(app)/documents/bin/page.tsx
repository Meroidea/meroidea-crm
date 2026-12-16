import { ArrowLeft, Trash2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/data/empty-state';
import { FileTypeIcon } from '@/components/data/file-type-icon';
import { ListPagination } from '@/components/data/list-pagination';
import { PageHeader } from '@/components/data/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { BIN_DAYS, binDaysLeft, binRemovalDate } from '@/modules/files/bin';
import { RestoreDocumentButton } from '@/modules/files/components/files-tools';
import { DOCUMENT_FORMATS, formatBytes } from '@/modules/files/formats';
import { countBin, listBin } from '@/modules/files/queries';
import { binFiltersSchema } from '@/modules/files/schemas';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Document Bin' };

/**
 * The document Bin (ADR-110): who deleted which document and when, a way back for 30 days, and
 * the record of documents whose files were removed for good. Nothing here opens a file.
 */
export default async function DocumentBinPage({ searchParams }: PageProps<'/documents/bin'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'files.manage');
  const filters = binFiltersSchema.parse(await searchParams);
  const [{ items, nextCursor }, inBin] = await Promise.all([listBin(ctx, filters), countBin(ctx)]);
  const removed = filters.view === 'removed';
  const now = new Date();

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Bin"
        description={`Deleted documents stay here for ${BIN_DAYS} days, where they can be restored. Then their files are removed for good. Nobody can open a document while it is in the Bin.`}
        actions={
          <Button asChild variant="outline">
            <Link href="/documents">
              <ArrowLeft aria-hidden /> Documents
            </Link>
          </Button>
        }
      />
      <nav aria-label="Bin views" className="flex gap-1 self-start rounded-lg bg-muted p-1">
        {(
          [
            ['bin', `In the Bin (${inBin})`],
            ['removed', 'Removed for good'],
          ] as const
        ).map(([view, label]) => (
          <Link
            key={view}
            href={view === 'bin' ? '/documents/bin' : '/documents/bin?view=removed'}
            aria-current={filters.view === view ? 'page' : undefined}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
              filters.view === view && 'bg-card text-foreground shadow-xs',
            )}
          >
            {label}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyState
              icon={Trash2}
              title={removed ? 'Nothing removed for good yet' : 'The Bin is empty'}
              description={
                removed
                  ? `Documents appear here once they have been in the Bin for ${BIN_DAYS} days.`
                  : 'Deleted documents appear here, with who deleted them and when.'
              }
            />
          </CardContent>
        </Card>
      ) : (
        <section
          aria-label={removed ? 'Removed for good' : 'In the Bin'}
          className="overflow-hidden rounded-xl border bg-card"
        >
          <ul className="divide-y">
            {items.map((item) => {
              const daysLeft = binDaysLeft(item.deletedAt, now);
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
                    <FileTypeIcon extension={item.extension} />
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.name}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {DOCUMENT_FORMATS[item.extension].label} · {formatBytes(item.sizeBytes)}
                        {item.folder ? ` · ${item.folder}` : ''}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Deleted by{' '}
                        <span className="font-medium text-foreground">
                          {item.deletedByName ?? 'someone (before the Bin kept names)'}
                        </span>{' '}
                        on{' '}
                        <time dateTime={item.deletedAt.toISOString()}>
                          {formatDateTime(ctx, item.deletedAt)}
                        </time>
                      </p>
                    </div>
                  </div>
                  {removed ? (
                    <p className="text-sm text-muted-foreground">
                      Removed for good on {formatDate(ctx, item.purgedAt)}
                    </p>
                  ) : (
                    <div className="flex items-center gap-3">
                      <p
                        className={cn(
                          'text-sm tabular-nums',
                          daysLeft <= 3 ? 'text-destructive-text' : 'text-muted-foreground',
                        )}
                        title={`Removed for good on ${formatDate(ctx, binRemovalDate(item.deletedAt))}`}
                      >
                        {daysLeft === 0
                          ? 'Being removed for good'
                          : `Removed for good in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`}
                      </p>
                      {daysLeft > 0 && <RestoreDocumentButton id={item.id} name={item.name} />}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <ListPagination
            pathname="/documents/bin"
            filters={{ view: removed ? 'removed' : undefined, cursor: filters.cursor }}
            nextCursor={nextCursor}
            shown={items.length}
          />
        </section>
      )}
    </div>
  );
}
