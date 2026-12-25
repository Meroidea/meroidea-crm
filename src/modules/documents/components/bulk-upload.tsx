'use client';

import { CheckCircle2, Files, Loader2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import { NativeSelect } from '@/components/forms/native-select';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { uploadScan } from '@/components/upload/upload-scan';
import { formatBytes } from '@/modules/files/formats';
import { suggestRequirement, type MatchCandidate } from '@/modules/documents/bulk-match';
import { RECORD_FILE_ACCEPT } from '@/modules/documents/formats';
import type {
  Checklist,
  ChecklistNames,
  ChecklistRecord,
  ChecklistRequirement,
} from '@/modules/documents/types';

import { fileProblem, sendFile } from './send-file';

/** Files per batch: enough for a person's whole pack, few enough to check each match by eye. */
export const MAX_BULK_FILES = 20;
// Files sent at once; more would only queue behind each other in the browser.
const PARALLEL = 3;
const LOOSE = '';

type Row = {
  key: string;
  file: File;
  requirementId: string;
  state: 'ready' | 'sending' | 'done' | 'failed';
  message: string | null;
};

function optionLabel(
  requirement: ChecklistRequirement,
  names: ChecklistNames,
  onOpportunity: boolean,
) {
  if (requirement.level === 'item' && requirement.itemTitle) {
    return `${requirement.typeName}, ${requirement.itemTitle}`;
  }
  if (requirement.level === 'contact' && onOpportunity) {
    return `${requirement.typeName}, ${names.contact}`;
  }
  return requirement.typeName;
}

/**
 * Several files at once (ADR-106 §15): each is matched to a checklist item by its name, the
 * person checks or changes every match, then each file goes through the same upload and checks
 * as a single one. A file that fails stays listed with the reason, to fix or drop.
 */
export function BulkUpload({
  checklist,
  record,
  names,
  onClose,
}: {
  checklist: Checklist;
  record: ChecklistRecord;
  names: ChecklistNames;
  onClose: () => void;
}) {
  const id = useId();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const via = record.opportunityId ?? null;
  const open = checklist.requirements.filter((requirement) => requirement.status !== 'waived');
  const candidates: MatchCandidate[] = open.map((requirement) => ({
    id: requirement.id,
    typeName: requirement.typeName,
    itemTitle: requirement.itemTitle,
    open: requirement.status === 'pending' || requirement.status === 'rejected',
  }));

  const update = (key: string, change: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));

  const choose = (picked: FileList | null) => {
    if (!picked) return;
    const room = MAX_BULK_FILES - rows.length;
    const files = [...picked].slice(0, Math.max(room, 0));
    setNote(
      picked.length > files.length
        ? `Up to ${MAX_BULK_FILES} files at a time. The first ${files.length} were added.`
        : null,
    );
    setRows((current) => [
      ...current,
      ...files.map((file) => {
        const problem = fileProblem(file);
        return {
          key: crypto.randomUUID(),
          file,
          requirementId: suggestRequirement(file.name, candidates) ?? LOOSE,
          state: problem ? ('failed' as const) : ('ready' as const),
          message: problem,
        };
      }),
    ]);
    if (input.current) input.current.value = '';
  };

  const sendAll = async () => {
    const queue = rows.filter(
      (row) => row.state === 'ready' || (row.state === 'failed' && !fileProblem(row.file)),
    );
    if (queue.length === 0) return;
    setSending(true);
    setNote(null);
    let failures = 0;
    const total = queue.length;
    const results: { fileName: string; problem: string | null }[] = [];
    uploadScan.batch(0, total);
    const worker = async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        update(row.key, { state: 'sending', message: null });
        const problem = await sendFile(
          row.file,
          {
            requirementId: row.requirementId || null,
            contactId: row.requirementId ? null : (record.contactId ?? null),
            opportunityId: row.requirementId ? null : (record.opportunityId ?? null),
            viaOpportunityId: via,
          },
          { batch: true },
        );
        if (problem) failures += 1;
        results.push({ fileName: row.file.name, problem });
        uploadScan.batch(results.length, total);
        update(row.key, problem ? { state: 'failed', message: problem } : { state: 'done' });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    await uploadScan.batchDone(results);
    setSending(false);
    router.refresh();
    // Files the browser refused never went, so they are still waiting too.
    const left = failures + rows.filter((row) => fileProblem(row.file)).length;
    if (left === 0) {
      setRows([]);
      onClose();
    } else {
      setRows((current) => current.filter((row) => row.state !== 'done'));
      setNote(
        `${left} ${left === 1 ? 'file was' : 'files were'} not added. Fix or remove ${left === 1 ? 'it' : 'them'} and try again.`,
      );
    }
  };

  const waiting = rows.filter((row) => row.state !== 'done' && !fileProblem(row.file)).length;

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-3" aria-labelledby={`${id}-title`}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-sm font-semibold">
          Upload several files
        </h3>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2"
          aria-label="Close"
          disabled={sending}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Each file is matched to a checklist item by its name. Check every match before uploading.
      </p>

      {rows.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1.5 p-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate font-medium" data-sensitive>
                  {row.file.name}
                </span>
                <span className="shrink-0 text-muted-foreground">{formatBytes(row.file.size)}</span>
                {row.state === 'sending' && (
                  <Loader2 aria-label="Uploading" className="size-3.5 shrink-0 animate-spin" />
                )}
                {row.state === 'done' && (
                  <CheckCircle2
                    aria-label="Uploaded"
                    className="size-3.5 shrink-0 text-positive-text"
                  />
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 shrink-0 px-1.5"
                  aria-label={`Remove ${row.file.name} from the list`}
                  disabled={sending}
                  onClick={() =>
                    setRows((current) => current.filter((other) => other.key !== row.key))
                  }
                >
                  <X aria-hidden />
                </Button>
              </div>
              <label className="sr-only" htmlFor={`${id}-${row.key}`}>
                Checklist item for {row.file.name}
              </label>
              <NativeSelect
                id={`${id}-${row.key}`}
                value={row.requirementId}
                disabled={sending || row.state === 'done'}
                onChange={(event) =>
                  update(row.key, {
                    requirementId: event.target.value,
                    ...(row.state === 'failed' && !fileProblem(row.file)
                      ? { state: 'ready' as const, message: null }
                      : {}),
                  })
                }
              >
                <option value={LOOSE}>Other files (not on the checklist)</option>
                {open.map((requirement) => (
                  <option key={requirement.id} value={requirement.id}>
                    {optionLabel(requirement, names, Boolean(record.opportunityId))}
                  </option>
                ))}
              </NativeSelect>
              {row.message && <p className="text-xs text-destructive-text">{row.message}</p>}
            </li>
          ))}
        </ul>
      )}

      {note && <p className="text-xs text-muted-foreground">{note}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          id={`${id}-files`}
          type="file"
          multiple
          accept={RECORD_FILE_ACCEPT}
          className="sr-only"
          disabled={sending || rows.length >= MAX_BULK_FILES}
          onChange={(event) => choose(event.target.files)}
        />
        <Button
          asChild
          size="sm"
          variant="outline"
          disabled={sending || rows.length >= MAX_BULK_FILES}
        >
          <label htmlFor={`${id}-files`} className="cursor-pointer">
            <Files aria-hidden /> {rows.length > 0 ? 'Add more files' : 'Choose files'}
          </label>
        </Button>
        {rows.length > 0 && (
          <ActionButton
            type="button"
            size="sm"
            disabled={sending}
            reason={waiting === 0 && 'Choose files to upload first'}
            onClick={sendAll}
          >
            {sending ? 'Uploading…' : `Upload ${waiting} ${waiting === 1 ? 'file' : 'files'}`}
          </ActionButton>
        )}
      </div>
    </section>
  );
}
