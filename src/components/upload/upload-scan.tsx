'use client';

import { FileX2, Check, TriangleAlert } from 'lucide-react';
import { useSyncExternalStore } from 'react';

import { FileTypeIcon } from '@/components/data/file-type-icon';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeUploadProblem, type UploadProblem } from '@/lib/upload-problem';
import { cn } from '@/lib/utils';

/*
 * One place shows what happens to a file after someone picks it: it is uploading, it is being
 * scanned, it was found safe, or it was refused and why. Upload screens report each step through
 * `uploadScan`; `UploadScanHost` (mounted once in the root layout) draws it. Kept outside React
 * state so the card and the message survive the upload form closing or the page refreshing its
 * data, which most upload screens do as soon as a file is saved.
 */

type Phase = 'uploading' | 'scanning' | 'clean';
type Status = { phase: Phase; fileName: string };
type Refusal = UploadProblem & { fileName: string };
type Snapshot = { status: Status | null; refusals: Refusal[] };

/** The scan takes milliseconds; this keeps it on screen long enough to be seen. */
const MIN_SCAN_MS = 1100;
/** How long "no threats found" stays before the card goes. */
const CLEAN_MS = 1800;

let snapshot: Snapshot = { status: null, refusals: [] };
const EMPTY: Snapshot = snapshot;
const listeners = new Set<() => void>();
let scanStartedAt = 0;
let hideTimer: ReturnType<typeof setTimeout> | undefined;

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Waits until the scanning step has been visible for at least MIN_SCAN_MS. */
async function letScanShow() {
  if (snapshot.status?.phase !== 'scanning') return;
  const left = MIN_SCAN_MS - (Date.now() - scanStartedAt);
  if (left > 0) await wait(left);
}

export const uploadScan = {
  /** The file is on its way to storage. */
  uploading(fileName: string) {
    clearTimeout(hideTimer);
    set({ status: { phase: 'uploading', fileName } });
  },
  /** The file has arrived and the server is checking it (the finish step runs the scan). */
  scanning(fileName: string) {
    clearTimeout(hideTimer);
    scanStartedAt = Date.now();
    set({ status: { phase: 'scanning', fileName } });
  },
  /** The server accepted the file: it was scanned and nothing was found. */
  async clean(fileName: string) {
    await letScanShow();
    set({ status: { phase: 'clean', fileName } });
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => set({ status: null }), CLEAN_MS);
  },
  /** The file was refused, by the scan or for any other reason; the message says why. */
  async refused(fileName: string, message: string) {
    await letScanShow();
    clearTimeout(hideTimer);
    set({
      status: null,
      refusals: [...snapshot.refusals, { fileName, ...describeUploadProblem(message) }],
    });
  },
  /** Several files at once: how far the batch has got. Each file is scanned as it arrives. */
  batch(checked: number, total: number) {
    clearTimeout(hideTimer);
    if (snapshot.status?.phase !== 'scanning') scanStartedAt = Date.now();
    set({ status: { phase: 'scanning', fileName: `${checked} of ${total} files checked` } });
  },
  /** The end of a batch: every refused file and its reason together, or "no threats found". */
  async batchDone(results: { fileName: string; problem: string | null }[]) {
    const refused = results.filter((result) => result.problem !== null);
    if (refused.length === 0) {
      const only = results.length === 1 ? results[0]?.fileName : undefined;
      await uploadScan.clean(only ?? `${results.length} files`);
      return;
    }
    await letScanShow();
    clearTimeout(hideTimer);
    set({
      status: null,
      refusals: [
        ...snapshot.refusals,
        ...refused.map((result) => ({
          fileName: result.fileName,
          ...describeUploadProblem(result.problem ?? ''),
        })),
      ],
    });
  },
  /** Hides the card without a result, e.g. when an upload is abandoned. */
  clear() {
    clearTimeout(hideTimer);
    set({ status: null });
  },
};

export function UploadScanHost() {
  const { status, refusals } = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => EMPTY,
  );
  return (
    <>
      {status && <ScanCard status={status} />}
      <RefusalDialog refusals={refusals} onClose={() => set({ refusals: [] })} />
    </>
  );
}

const TEXT: Record<Phase, { title: string; detail: string }> = {
  uploading: { title: 'Uploading', detail: 'Sending the file securely…' },
  scanning: {
    title: 'Scanning for threats',
    detail: 'Checking for macros, hidden programs and other attacks…',
  },
  clean: { title: 'Scanned: no threats found', detail: 'Nothing harmful was found. Saved.' },
};

function ScanCard({ status }: { status: Status }) {
  const text = TEXT[status.phase];
  return (
    <div
      role="status"
      aria-live="polite"
      data-phase={status.phase}
      className={cn(
        'fixed bottom-4 left-1/2 z-[60] flex w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 animate-in items-center gap-3.5 rounded-2xl border border-card p-3.5 pr-4 text-foreground shadow-lg transition-colors duration-200 fade-in-0 slide-in-from-bottom-2',
        status.phase === 'clean' ? 'bg-notice-success' : 'bg-notice-info',
      )}
    >
      <ScanDocument phase={status.phase} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{text.title}</p>
        <p className="truncate text-xs text-muted-foreground" title={status.fileName}>
          {status.fileName}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{text.detail}</p>
      </div>
    </div>
  );
}

/** A small page whose lines fill in while uploading, a beam sweeps it while scanning, and a
 *  shield marks it once it is found safe. */
function ScanDocument({ phase }: { phase: Phase }) {
  return (
    <div aria-hidden className="relative shrink-0">
      <div
        className={cn(
          'upload-scan-page relative h-14 w-11 overflow-hidden rounded-md border bg-card shadow-xs transition-colors duration-300',
          phase === 'clean' ? 'border-primary/50' : 'border-border',
        )}
      >
        <div className="flex flex-col gap-1.5 px-2 pt-2.5">
          {[100, 80, 92, 60, 85].map((width, index) => (
            <span
              key={width}
              className={cn(
                'upload-scan-line block h-1 rounded-full',
                phase === 'clean' ? 'bg-primary/35' : 'bg-muted-foreground/25',
              )}
              style={{ width: `${width}%`, animationDelay: `${index * 120}ms` }}
            />
          ))}
        </div>
        {phase === 'scanning' && <span className="upload-scan-beam" />}
      </div>
      {phase === 'clean' && (
        <span className="absolute -right-1.5 -bottom-1.5 grid size-6 animate-in place-items-center rounded-full bg-primary text-primary-foreground shadow-sm duration-300 zoom-in-50">
          <Check className="size-3.5" />
        </span>
      )}
    </div>
  );
}

function RefusalDialog({ refusals, onClose }: { refusals: Refusal[]; onClose: () => void }) {
  const many = refusals.length > 1;
  const allBlocked = refusals.length > 0 && refusals.every((refusal) => refusal.blocked);
  const title = allBlocked
    ? many
      ? 'Files blocked for your safety'
      : 'File blocked for your safety'
    : many
      ? 'Some files could not be uploaded'
      : 'This file could not be uploaded';
  const summary = allBlocked
    ? `We scanned ${many ? 'them' : 'it'} before saving and found something that could harm your computer or this system. ${many ? 'They were' : 'It was'} deleted and not saved.`
    : `${many ? 'These files were' : 'It was'} not added. The reason is below.`;
  const Icon = allBlocked ? FileX2 : TriangleAlert;

  return (
    <Dialog open={refusals.length > 0} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive-text">
            <Icon className="size-5" aria-hidden />
          </span>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{summary}</DialogDescription>
          </DialogHeader>
        </div>
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
          {refusals.map((refusal, index) => (
            <li
              // The same file can be refused twice; the order is stable while the dialog is open.
              key={`${index}-${refusal.fileName}`}
              className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3"
            >
              <FileTypeIcon extension={refusal.fileName} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium break-all">{refusal.fileName}</p>
                <p className="mt-0.5 text-sm text-destructive-text">
                  {refusal.blocked && <span className="sr-only">Threat found: </span>}
                  {refusal.reason}
                </p>
                {refusal.advice && (
                  <p className="mt-1 text-xs text-muted-foreground">{refusal.advice}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" onClick={onClose} autoFocus>
            OK
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
