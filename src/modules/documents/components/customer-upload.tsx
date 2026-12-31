'use client';

import { createBrowserClient } from '@supabase/ssr';
import { CheckCircle2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import { uploadScan } from '@/components/upload/upload-scan';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/utils';
import { authCookieOptions } from '@/lib/auth-cookies';
import { publicEnv } from '@/lib/env.public';
import {
  finishCustomerUploadAction,
  startCustomerUploadAction,
} from '@/modules/documents/public-actions';
import {
  RECORD_FILE_ACCEPT,
  RECORD_FILE_FORMATS,
  recordFileExtension,
  recordFileProblem,
} from '@/modules/documents/formats';
import type { CustomerItemState } from '@/modules/documents/public';
import { finishPortalUploadAction, startPortalUploadAction } from '@/modules/portal/public-actions';

type Item = {
  /** Set when the list comes from the client portal (ADR-116): the request the item is part of. */
  requestId?: string;
  requirementId: string;
  name: string;
  itemTitle: string | null;
  state: CustomerItemState;
};

const STATE_TEXT: Record<CustomerItemState, string> = {
  needed: 'Needed',
  again: 'Please send a new copy',
  received: 'Received, thank you',
  accepted: 'Accepted',
};
const STATE_STYLE: Record<CustomerItemState, string> = {
  needed: 'bg-muted text-muted-foreground',
  again: 'bg-destructive/10 text-destructive-text',
  received: 'bg-accent text-accent-foreground',
  accepted: 'bg-primary/10 text-positive-text',
};

const MAX_FILES_AT_ONCE = 10;
const INTERRUPTED = 'The upload did not complete. Check your connection and try again.';

/** Never throws, so the row's busy state always ends; a dropped connection is a reason. */
async function sendOne(token: string, item: Item, file: File, website: string) {
  const problem = recordFileProblem(file.name, file.size);
  const extension = recordFileExtension(file.name);
  if (problem || !extension) return problem;
  try {
    return await sendChecked(token, item, file, extension, website);
  } catch {
    return INTERRUPTED;
  }
}

async function sendChecked(
  token: string,
  item: Item,
  file: File,
  extension: NonNullable<ReturnType<typeof recordFileExtension>>,
  website: string,
): Promise<string | null> {
  uploadScan.uploading(file.name);
  const { requestId, requirementId } = item;
  const start = { token, requirementId, fileName: file.name, sizeBytes: file.size, website };
  const ticket = requestId
    ? await startPortalUploadAction({ ...start, requestId })
    : await startCustomerUploadAction(start);
  if (!ticket.ok) return ticket.error.message;
  const sent = await createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    cookieOptions: authCookieOptions,
  })
    .storage.from('documents')
    .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
      contentType: RECORD_FILE_FORMATS[extension].mimeType,
    });
  if (sent.error) return INTERRUPTED;
  // The finish step checks the file and scans it for threats before keeping it.
  uploadScan.scanning(file.name);
  const finish = { token, requirementId, fileName: file.name, path: ticket.data.path };
  const saved = requestId
    ? await finishPortalUploadAction({ ...finish, requestId })
    : await finishCustomerUploadAction(finish);
  return saved.ok ? null : saved.error.message;
}

function ItemRow({ token, item, honeypot }: { token: string; item: Item; honeypot: () => string }) {
  const id = useId();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [sentHere, setSentHere] = useState(false);
  const [seenState, setSeenState] = useState(item.state);
  const [sent, setSent] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The server's state wins as soon as it changes (after the refresh, or when the business
  // later accepts or asks again); until then a file sent from here shows as received.
  if (seenState !== item.state) {
    setSeenState(item.state);
    setSentHere(false);
  }
  const state: CustomerItemState =
    sentHere && (item.state === 'needed' || item.state === 'again') ? 'received' : item.state;

  return (
    <li className="flex flex-col gap-2 border-b py-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium">
          {item.name}
          {item.itemTitle && (
            <span className="font-normal text-muted-foreground">, {item.itemTitle}</span>
          )}
        </span>
        <Badge variant="outline" className={cn('border-transparent', STATE_STYLE[state])}>
          {STATE_TEXT[state]}
        </Badge>
      </div>
      {sent.length > 0 && (
        <ul className="flex flex-col gap-1">
          {sent.map((name, index) => (
            <li
              key={`${name}-${index}`}
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <CheckCircle2 aria-hidden className="size-3.5 shrink-0 text-positive-text" />
              <span className="min-w-0 truncate">{name}</span>
            </li>
          ))}
        </ul>
      )}
      {state !== 'accepted' && (
        <div>
          <input
            ref={input}
            id={id}
            type="file"
            multiple
            accept={RECORD_FILE_ACCEPT}
            className="sr-only"
            disabled={busy}
            onChange={async (event) => {
              const chosen = [...(event.target.files ?? [])];
              const files = chosen.slice(0, MAX_FILES_AT_ONCE);
              if (files.length === 0) return;
              setBusy(true);
              setError(null);
              const problems: string[] = [];
              if (chosen.length > files.length) {
                problems.push(
                  `Only ${MAX_FILES_AT_ONCE} files can be sent at once; the other ${
                    chosen.length - files.length
                  } were not sent. Choose them again.`,
                );
              }
              const results: { fileName: string; problem: string | null }[] = [];
              for (const file of files) {
                const problem = await sendOne(token, item, file, honeypot());
                results.push({ fileName: file.name, problem });
                if (!problem) {
                  setSent((current) => [...current, file.name]);
                  setSentHere(true);
                }
              }
              // Refused files and their reasons are shown together in the upload message.
              await uploadScan.batchDone(results);
              setBusy(false);
              if (input.current) input.current.value = '';
              setError(problems.length > 0 ? problems.join(' ') : null);
              router.refresh();
            }}
          />
          <Button
            asChild
            size="sm"
            variant={state === 'received' ? 'outline' : 'default'}
            disabled={busy}
          >
            <label htmlFor={id} className="cursor-pointer">
              <Upload aria-hidden />{' '}
              {busy ? 'Uploading…' : state === 'received' ? 'Add another file' : 'Upload'}
            </label>
          </Button>
        </div>
      )}
      {error && (
        <Notice tone="error" role="alert" size="sm" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </li>
  );
}

/**
 * The customer's list of requested documents (ADR-106 §16). Each takes one or more files, which
 * the business then checks; nothing already sent can be opened from here.
 */
export function CustomerUpload({
  token,
  items,
  empty = 'Nothing is needed through this link any more. Thank you.',
}: {
  token: string;
  items: Item[];
  empty?: string;
}) {
  const trap = useRef<HTMLInputElement>(null);
  if (items.length === 0) {
    return (
      <p className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">{empty}</p>
    );
  }
  return (
    <div className="rounded-lg border bg-card px-4">
      {/* Hidden from people; a script that fills every field gives itself away. */}
      <input
        ref={trap}
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="absolute -left-[9999px] size-px opacity-0"
      />
      <ul>
        {items.map((item) => (
          <ItemRow
            key={item.requirementId}
            token={token}
            item={item}
            honeypot={() => trap.current?.value ?? ''}
          />
        ))}
      </ul>
      <p className="border-t py-3 text-xs text-muted-foreground">
        PDF, photos (JPEG, PNG, WebP, HEIC) or Word documents, up to 15 MB each.
      </p>
    </div>
  );
}
