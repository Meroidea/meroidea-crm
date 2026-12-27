'use client';

import {
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';

import { FileTypeIcon } from '@/components/data/file-type-icon';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatDate } from '@/lib/format';
import { formatBytes } from '@/modules/files/formats';
import {
  checkStaffDocumentAction,
  removeStaffDocumentAction,
  staffDocumentUrlAction,
} from '@/modules/staff-files/actions';
import {
  CATEGORY_LABELS,
  DOCUMENT_CATEGORIES,
  OWN_CATEGORIES,
  staffDocumentState,
  staffDocumentType,
  type StaffDocumentCategory,
} from '@/modules/staff-files/catalog';
import type { StaffDocumentRow } from '@/modules/staff-files/queries';

import { DocumentForm } from './document-form';
import { StaffDocumentBadge } from './state-badge';

type Row = Omit<StaffDocumentRow, 'uploadedByName'> & { uploadedByName: string | null };
type Dialog = { mode: 'add' } | { mode: 'renew' | 'edit'; row: Row } | null;

/** Worst first, so what needs doing is at the top of each group. */
const ORDER = { expired: 0, soon: 1, to_check: 2, no_expiry: 3, ok: 4, replaced: 5 };

/**
 * The documents on a person's file, with what can be done to each. On the staff profile it
 * manages them; on a person's own page (`employeeId: null`) it only opens and renews.
 */
/** The facts as one line that starts with a capital, unless it starts with a file's own name. */
function sentence(facts: string[]): string {
  const line = facts.join(', ');
  return /^(issued|no file) /.test(line) ? line.charAt(0).toUpperCase() + line.slice(1) : line;
}

export function DocumentList({
  employeeId,
  documents,
  categories,
  today,
  timezone,
  emptyText,
  addLabel = 'Add document',
}: {
  employeeId: string | null;
  documents: Row[];
  categories: readonly StaffDocumentCategory[];
  today: string;
  timezone: string;
  emptyText: string;
  addLabel?: string;
}) {
  const own = employeeId === null;
  const { run, error, isPending, setError } = useActionRunner();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const listed = documents
    .filter((row) => categories.includes(row.category))
    .map((row) => ({ row, state: staffDocumentState(row, today) }))
    .sort((a, b) => ORDER[a.state.kind] - ORDER[b.state.kind]);
  const current = listed.filter(({ state }) => state.kind !== 'replaced');
  const replaced = listed.filter(({ state }) => state.kind === 'replaced');
  const groups = DOCUMENT_CATEGORIES.filter((key) => categories.includes(key))
    .map((key) => ({ key, items: current.filter(({ row }) => row.category === key) }))
    .filter((group) => group.items.length > 0);
  const waitingFor = new Set(
    current.flatMap(({ row, state }) =>
      state.kind === 'to_check' && row.replacesId ? [row.replacesId] : [],
    ),
  );

  const download = (row: Row) =>
    run(
      () => staffDocumentUrlAction({ id: row.id }),
      ({ url }) => window.location.assign(url),
    );

  const item = ({ row, state }: (typeof listed)[number]) => {
    const label = staffDocumentType(row.documentType).label;
    const facts = [
      row.title === label ? null : label,
      row.issuer ? `issued by ${row.issuer}` : null,
      row.issuedOn ? `issued ${formatCalendarDate(row.issuedOn)}` : null,
      row.fileName
        ? `${row.fileName}${row.sizeBytes ? ` (${formatBytes(row.sizeBytes)})` : ''}`
        : 'no file added',
      `added ${formatDate({ tenant: { timezone } }, row.createdAt)}${row.uploadedByName ? ` by ${row.uploadedByName}` : ''}`,
    ].filter((fact) => fact !== null);
    return (
      <li key={row.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {row.fileName ? (
            <FileTypeIcon extension={row.fileName} />
          ) : (
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <FileText aria-hidden className="size-5" />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h4 className="font-medium wrap-anywhere">{row.title}</h4>
              <StaffDocumentBadge state={state} />
            </div>
            {row.expiresOn && (
              <p className="mt-0.5 text-sm">Expires {formatCalendarDate(row.expiresOn)}</p>
            )}
            <p className="mt-0.5 text-xs wrap-anywhere text-muted-foreground">{sentence(facts)}</p>
            {waitingFor.has(row.id) && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                A new one has been sent in and is waiting to be checked.
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {!own && state.kind === 'to_check' && (
            <Button
              size="sm"
              disabled={isPending}
              onClick={() => run(() => checkStaffDocumentAction({ id: row.id }))}
              aria-label={`Mark ${row.title} as checked`}
            >
              <CheckCircle2 aria-hidden /> Mark as checked
            </Button>
          )}
          {row.fileName && (
            <Button
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => download(row)}
              aria-label={`Download ${row.title}`}
            >
              <Download aria-hidden /> Download
            </Button>
          )}
          {!['to_check', 'replaced'].includes(state.kind) &&
            !waitingFor.has(row.id) &&
            (!own || OWN_CATEGORIES.includes(row.category)) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog({ mode: 'renew', row })}
                aria-label={`Renew ${row.title}`}
              >
                <RefreshCw aria-hidden /> Renew
              </Button>
            )}
          {!own && (
            <>
              {state.kind !== 'replaced' && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => setDialog({ mode: 'edit', row })}
                  aria-label={`Edit ${row.title}`}
                >
                  <Pencil aria-hidden />
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => setRemoving(row)}
                aria-label={`Remove ${row.title}`}
              >
                <Trash2 aria-hidden />
              </Button>
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Button onClick={() => setDialog({ mode: 'add' })}>
          <FilePlus2 aria-hidden /> {addLabel}
        </Button>
      </div>
      {message && (
        <Notice tone="success" role="status" onDismiss={() => setMessage(null)}>
          {message}
        </Notice>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {groups.length === 0 && (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          {emptyText}
        </p>
      )}
      {groups.map((group) => (
        <section key={group.key} aria-label={CATEGORY_LABELS[group.key]}>
          {groups.length + categories.length > 2 && (
            <h3 className="mb-2 text-sm font-medium text-muted-foreground">
              {CATEGORY_LABELS[group.key]}
            </h3>
          )}
          <ul className="divide-y rounded-xl border">{group.items.map(item)}</ul>
        </section>
      ))}
      {replaced.length > 0 && (
        <details className="rounded-xl border">
          <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium">
            Earlier versions ({replaced.length})
          </summary>
          <ul className="divide-y border-t">{replaced.map(item)}</ul>
        </details>
      )}

      {dialog && (
        <DocumentForm
          key={dialog.mode === 'add' ? 'add' : `${dialog.mode}-${dialog.row.id}`}
          mode={dialog.mode}
          employeeId={employeeId}
          categories={own ? OWN_CATEGORIES : categories}
          subject={dialog.mode === 'add' ? undefined : dialog.row}
          onClose={() => setDialog(null)}
          onSaved={setMessage}
        />
      )}
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing?.fileName
                ? 'The file is deleted for good and cannot be brought back. The audit log keeps a record that it was removed.'
                : 'The audit log keeps a record that it was removed.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={isPending}
              onClick={() => {
                const row = removing;
                if (!row) return;
                setRemoving(null);
                run(
                  () => removeStaffDocumentAction({ id: row.id }),
                  () => setMessage(`${row.title} removed.`),
                );
              }}
            >
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
