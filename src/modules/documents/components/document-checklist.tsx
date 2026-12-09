'use client';

import { createBrowserClient } from '@supabase/ssr';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  ListPlus,
  Pencil,
  RotateCcw,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { publicEnv } from '@/lib/env.public';
import { formatCalendarDate, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { formatBytes } from '@/modules/files/formats';
import {
  addRequirementAction,
  decideRequirementAction,
  documentDownloadAction,
  finishDocumentUploadAction,
  removeDocumentAction,
  startDocumentUploadAction,
  syncChecklistAction,
  updateRequirementAction,
} from '@/modules/documents/actions';
import {
  checklistProgress,
  DOCUMENT_STATUS_LABELS,
  expiryState,
  MAX_RECORD_FILE_BYTES,
  RECORD_FILE_ACCEPT,
  RECORD_FILE_FORMATS,
  recordFileExtension,
  type DocumentStatus,
} from '@/modules/documents/formats';
import type { Checklist, ChecklistFile, ChecklistRequirement } from '@/modules/documents/types';

export type ChecklistPermissions = {
  upload: boolean;
  download: boolean;
  verify: boolean;
  remove: boolean;
};

type Names = { contact: string; opportunity: string; item: string };

/** Where the checklist is shown: an opportunity (its person's documents are reached through it) or a contact. */
type ChecklistRecord =
  { opportunityId: string; contactId?: never } | { contactId: string; opportunityId?: never };

const STATUS_STYLE: Record<DocumentStatus, string> = {
  pending: 'bg-muted text-muted-foreground',
  received: 'bg-accent text-accent-foreground',
  verified: 'bg-primary/10 text-positive-text',
  rejected: 'bg-destructive/10 text-destructive-text',
  waived: 'bg-muted text-muted-foreground line-through decoration-1',
};

function StatusBadge({ status }: { status: DocumentStatus }) {
  return (
    <Badge variant="outline" className={cn('border-transparent', STATUS_STYLE[status])}>
      {DOCUMENT_STATUS_LABELS[status]}
    </Badge>
  );
}

function ExpiryBadge({ expiresOn, today }: { expiresOn: string | null; today: string }) {
  const state = expiryState(expiresOn, today);
  if (state.kind === 'none') return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-warning-border bg-warning px-1.5 py-0.5 text-xs text-warning-text">
      <AlertTriangle aria-hidden className="size-3" />
      {state.kind === 'expired'
        ? `Expired ${formatCalendarDate(expiresOn)}`
        : state.days === 0
          ? 'Expires today'
          : `Expires in ${state.days} ${state.days === 1 ? 'day' : 'days'}`}
    </span>
  );
}

/** Sends one file through the two-step upload: ticket, bytes straight to storage, check. */
async function sendFile(
  file: File,
  target: {
    requirementId: string | null;
    contactId: string | null;
    opportunityId: string | null;
    viaOpportunityId: string | null;
  },
): Promise<string | null> {
  const extension = recordFileExtension(file.name);
  if (!extension) return 'Use a PDF, a photo (JPEG, PNG, WebP or HEIC) or a Word document.';
  if (file.size > MAX_RECORD_FILE_BYTES) return 'Files can be up to 15 MB.';
  const ticket = await startDocumentUploadAction({
    ...target,
    fileName: file.name,
    sizeBytes: file.size,
  });
  if (!ticket.ok) return ticket.error.message;
  const sent = await createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey)
    .storage.from('documents')
    .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
      contentType: RECORD_FILE_FORMATS[extension].mimeType,
    });
  if (sent.error) return 'The upload did not complete. Try again.';
  const saved = await finishDocumentUploadAction({
    ...target,
    fileName: file.name,
    path: ticket.data.path,
  });
  return saved.ok ? null : saved.error.message;
}

function UploadControl({
  label,
  target,
  onError,
  compact,
}: {
  label: string;
  target: Parameters<typeof sendFile>[1];
  onError: (message: string | null) => void;
  compact?: boolean;
}) {
  const id = useId();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input
        ref={input}
        id={id}
        type="file"
        accept={RECORD_FILE_ACCEPT}
        className="sr-only"
        disabled={busy}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          setBusy(true);
          onError(null);
          const problem = await sendFile(file, target);
          setBusy(false);
          if (input.current) input.current.value = '';
          if (problem) onError(`${file.name}: ${problem}`);
          else router.refresh();
        }}
      />
      <Button asChild size="sm" variant={compact ? 'ghost' : 'outline'} disabled={busy}>
        <label htmlFor={id} className="cursor-pointer">
          <Upload aria-hidden /> {busy ? 'Uploading…' : label}
        </label>
      </Button>
    </>
  );
}

function FileRow({
  file,
  via,
  canDownload,
  canRemove,
  timezone,
  onError,
  run,
}: {
  file: ChecklistFile;
  via: string | null;
  canDownload: boolean;
  canRemove: boolean;
  timezone: string;
  onError: (message: string | null) => void;
  run: ReturnType<typeof useActionRunner>['run'];
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="flex items-center gap-2 text-xs">
      <FileText aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span className="max-w-full min-w-0 truncate font-medium" data-sensitive>
          {file.fileName}
        </span>
        <span className="text-muted-foreground">
          {formatBytes(file.sizeBytes)} · {file.uploadedByName ?? 'Someone'} ·{' '}
          {formatDate({ tenant: { timezone } }, file.createdAt)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {canDownload && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2"
            aria-label={`Download ${file.fileName}`}
            onClick={async () => {
              onError(null);
              const result = await documentDownloadAction({ id: file.id, viaOpportunityId: via });
              if (result.ok) window.location.assign(result.data.url);
              else onError(result.error.message);
            }}
          >
            <Download aria-hidden />
          </Button>
        )}
        {canRemove &&
          (confirming ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2"
                onClick={() =>
                  run(
                    () => removeDocumentAction({ id: file.id, viaOpportunityId: via }),
                    () => setConfirming(false),
                  )
                }
              >
                Remove
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                onClick={() => setConfirming(false)}
              >
                Keep
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              aria-label={`Remove ${file.fileName}`}
              onClick={() => setConfirming(true)}
            >
              <Trash2 aria-hidden />
            </Button>
          ))}
      </span>
    </li>
  );
}

function RequirementRow({
  requirement,
  via,
  can,
  today,
  timezone,
}: {
  requirement: ChecklistRequirement;
  via: string | null;
  can: ChecklistPermissions;
  today: string;
  timezone: string;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [mode, setMode] = useState<'idle' | 'reject' | 'details'>('idle');
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState({
    expiresOn: requirement.expiresOn ?? '',
    dueDate: requirement.dueDate ?? '',
    notes: requirement.notes ?? '',
  });
  const decide = (
    status: 'verified' | 'rejected' | 'waived' | 'pending',
    why: string | null = null,
  ) =>
    run(
      () =>
        decideRequirementAction({ id: requirement.id, status, reason: why, viaOpportunityId: via }),
      () => setMode('idle'),
    );
  const decided = ['verified', 'rejected', 'waived'].includes(requirement.status);
  const ids = useId();

  return (
    <li className="flex flex-col gap-2 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{requirement.typeName}</span>
        <StatusBadge status={requirement.status} />
        {requirement.status !== 'waived' && (
          <ExpiryBadge expiresOn={requirement.expiresOn} today={today} />
        )}
        {requirement.dueDate &&
          requirement.status !== 'verified' &&
          requirement.status !== 'waived' && (
            <span className="text-xs text-muted-foreground">
              Due {formatCalendarDate(requirement.dueDate)}
            </span>
          )}
      </div>

      {requirement.neededFor.length > 0 &&
        requirement.status !== 'verified' &&
        requirement.status !== 'waived' && (
          <p className="text-xs text-muted-foreground">
            Needed to move to {requirement.neededFor.join(', ')}
          </p>
        )}
      {requirement.status === 'rejected' && requirement.rejectionReason && (
        <p className="text-xs text-destructive-text">Rejected: {requirement.rejectionReason}</p>
      )}
      {decided && requirement.verifiedAt && (
        <p className="text-xs text-muted-foreground">
          {DOCUMENT_STATUS_LABELS[requirement.status as DocumentStatus]} by{' '}
          {requirement.verifiedByName ?? 'a former member'} on{' '}
          {formatDate({ tenant: { timezone } }, requirement.verifiedAt)}
        </p>
      )}
      {requirement.notes && mode !== 'details' && (
        <p className="text-xs whitespace-pre-line text-muted-foreground" data-sensitive>
          {requirement.notes}
        </p>
      )}

      {requirement.files.length > 0 && (
        <ul className="flex flex-col gap-1">
          {requirement.files.map((file) => (
            <FileRow
              key={file.id}
              file={file}
              via={via}
              canDownload={can.download || !requirement.isSensitive}
              canRemove={can.remove}
              timezone={timezone}
              onError={setError}
              run={run}
            />
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {can.upload && requirement.status !== 'waived' && (
          <UploadControl
            label={requirement.files.length > 0 ? 'Add file' : 'Upload'}
            target={{
              requirementId: requirement.id,
              contactId: null,
              opportunityId: null,
              viaOpportunityId: via,
            }}
            onError={setError}
          />
        )}
        {can.verify && requirement.status === 'received' && (
          <>
            <Button type="button" size="sm" disabled={isPending} onClick={() => decide('verified')}>
              <CheckCircle2 aria-hidden /> Verify
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => setMode(mode === 'reject' ? 'idle' : 'reject')}
            >
              <XCircle aria-hidden /> Reject
            </Button>
          </>
        )}
        {can.verify && (requirement.status === 'pending' || requirement.status === 'rejected') && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => decide('waived')}
          >
            Waive
          </Button>
        )}
        {can.verify && decided && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => decide('pending')}
          >
            <RotateCcw aria-hidden /> Reopen
          </Button>
        )}
        {can.upload && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setMode(mode === 'details' ? 'idle' : 'details')}
          >
            <Pencil aria-hidden /> Details
          </Button>
        )}
      </div>

      {mode === 'reject' && (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            decide('rejected', reason);
          }}
        >
          <Field name={`${ids}-reason`} label="Why is it rejected?" className="flex-1" required>
            <Input
              id={`${ids}-reason`}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. Blurry, or the wrong page"
            />
          </Field>
          <Button
            type="submit"
            size="sm"
            variant="destructive"
            disabled={isPending || !reason.trim()}
          >
            Reject
          </Button>
        </form>
      )}

      {mode === 'details' && (
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            run(
              () =>
                updateRequirementAction({
                  id: requirement.id,
                  ...details,
                  viaOpportunityId: via,
                }),
              () => setMode('idle'),
            );
          }}
        >
          <Field name={`${ids}-expires`} label="Expires on">
            <Input
              id={`${ids}-expires`}
              type="date"
              value={details.expiresOn}
              onChange={(event) => setDetails({ ...details, expiresOn: event.target.value })}
            />
          </Field>
          <Field name={`${ids}-due`} label="Needed by">
            <Input
              id={`${ids}-due`}
              type="date"
              value={details.dueDate}
              onChange={(event) => setDetails({ ...details, dueDate: event.target.value })}
            />
          </Field>
          <Field name={`${ids}-notes`} label="Notes" className="sm:col-span-2">
            <Textarea
              id={`${ids}-notes`}
              rows={2}
              maxLength={2000}
              value={details.notes}
              onChange={(event) => setDetails({ ...details, notes: event.target.value })}
            />
          </Field>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode('idle')}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isPending}>
              Save
            </Button>
          </div>
        </form>
      )}
      <ErrorNote error={error} />
    </li>
  );
}

function Group({
  title,
  requirements,
  via,
  can,
  today,
  timezone,
}: {
  title: string;
  requirements: ChecklistRequirement[];
  via: string | null;
  can: ChecklistPermissions;
  today: string;
  timezone: string;
}) {
  if (requirements.length === 0) return null;
  const progress = checklistProgress(requirements.map((requirement) => requirement.status));
  return (
    <section className="flex flex-col">
      <h3 className="flex items-center justify-between gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        <span className="truncate">{title}</span>
        <span className="shrink-0 font-normal normal-case">
          {progress.done} of {progress.total} done
        </span>
      </h3>
      <ul>
        {requirements.map((requirement) => (
          <RequirementRow
            key={requirement.id}
            requirement={requirement}
            via={via}
            can={can}
            today={today}
            timezone={timezone}
          />
        ))}
      </ul>
    </section>
  );
}

function AddDocument({
  checklist,
  record,
  names,
}: {
  checklist: Checklist;
  record: ChecklistRecord;
  names: Names;
}) {
  const { run, error, isPending } = useActionRunner();
  const [open, setOpen] = useState(false);
  const [typeId, setTypeId] = useState('');
  const [itemId, setItemId] = useState('');
  const ids = useId();
  const type = checklist.addableTypes.find((candidate) => candidate.id === typeId);
  if (checklist.addableTypes.length === 0) return null;
  if (!open) {
    return (
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <ListPlus aria-hidden /> Add a document
      </Button>
    );
  }
  const levelName = { contact: names.contact, opportunity: names.opportunity, item: names.item };
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () =>
            addRequirementAction({
              documentTypeId: typeId,
              contactId: record.contactId ?? null,
              opportunityId: type?.level === 'opportunity' ? (record.opportunityId ?? null) : null,
              opportunityItemId: type?.level === 'item' ? itemId : null,
              viaOpportunityId: record.opportunityId ?? null,
            }),
          () => {
            setOpen(false);
            setTypeId('');
            setItemId('');
          },
        );
      }}
    >
      <Field name={`${ids}-type`} label="Document" className="flex-1">
        <NativeSelect
          id={`${ids}-type`}
          value={typeId}
          onChange={(event) => setTypeId(event.target.value)}
        >
          <option value="">Choose…</option>
          {checklist.addableTypes.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.name} ({levelName[candidate.level].toLowerCase()})
            </option>
          ))}
        </NativeSelect>
      </Field>
      {type?.level === 'item' && (
        <Field name={`${ids}-item`} label={names.item} className="flex-1">
          <NativeSelect
            id={`${ids}-item`}
            value={itemId}
            onChange={(event) => setItemId(event.target.value)}
          >
            <option value="">Choose…</option>
            {checklist.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={isPending || !typeId || (type?.level === 'item' && !itemId)}
        >
          Add
        </Button>
      </div>
      <ErrorNote error={error} />
    </form>
  );
}

/**
 * A record's document checklist (milestone 10): its person's own documents, the opportunity's,
 * and each item's, with upload, verify or reject, waive, expiry and audited downloads. A
 * document verified once shows as verified wherever it is required.
 */
export function DocumentChecklist({
  checklist,
  record,
  names,
  can,
  today,
  timezone,
}: {
  checklist: Checklist;
  record: ChecklistRecord;
  names: Names;
  can: ChecklistPermissions;
  today: string;
  timezone: string;
}) {
  const { run, error, setError } = useActionRunner();
  const via = record.opportunityId ?? null;
  const contactLevel = checklist.requirements.filter(
    (requirement) => requirement.level === 'contact',
  );
  const opportunityLevel = checklist.requirements.filter(
    (requirement) => requirement.level === 'opportunity',
  );
  const itemGroups = checklist.items
    .map((item) => ({
      item,
      requirements: checklist.requirements.filter((requirement) => requirement.itemId === item.id),
    }))
    .filter((group) => group.requirements.length > 0);
  const empty = checklist.requirements.length === 0 && checklist.looseFiles.length === 0;

  return (
    <div className="flex flex-col gap-4">
      {checklist.missingRequired > 0 && can.upload && record.opportunityId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-border bg-warning px-3 py-2 text-sm text-warning-text">
          <span>
            {checklist.missingRequired} required{' '}
            {checklist.missingRequired === 1 ? 'document is' : 'documents are'} not on this
            checklist yet.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => run(() => syncChecklistAction({ opportunityId: record.opportunityId }))}
          >
            Add them
          </Button>
        </div>
      )}

      {empty && (
        <p className="text-sm text-muted-foreground">
          No documents yet. Document types are set up in Settings, under Documents.
        </p>
      )}

      <Group
        title={record.opportunityId ? `${names.contact}’s documents` : 'Checklist'}
        requirements={contactLevel}
        via={via}
        can={can}
        today={today}
        timezone={timezone}
      />
      <Group
        title={`${names.opportunity} documents`}
        requirements={opportunityLevel}
        via={via}
        can={can}
        today={today}
        timezone={timezone}
      />
      {itemGroups.map((group) => (
        <Group
          key={group.item.id}
          title={group.item.title}
          requirements={group.requirements}
          via={via}
          can={can}
          today={today}
          timezone={timezone}
        />
      ))}

      {(checklist.looseFiles.length > 0 || can.upload) && (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Other files
          </h3>
          {checklist.looseFiles.length > 0 && (
            <ul className="flex flex-col gap-1">
              {checklist.looseFiles.map((file) => (
                <FileRow
                  key={file.id}
                  file={file}
                  via={via}
                  canDownload={can.download}
                  canRemove={can.remove}
                  timezone={timezone}
                  onError={setError}
                  run={run}
                />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-1.5">
            {can.upload && (
              <UploadControl
                label="Upload a file"
                compact
                target={{
                  requirementId: null,
                  contactId: record.contactId ?? null,
                  opportunityId: record.opportunityId ?? null,
                  viaOpportunityId: via,
                }}
                onError={setError}
              />
            )}
            {can.upload && <AddDocument checklist={checklist} record={record} names={names} />}
          </div>
        </section>
      )}
      <ErrorNote error={error} />
    </div>
  );
}
