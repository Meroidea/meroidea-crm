'use client';

import { createBrowserClient } from '@supabase/ssr';
import { ArrowLeft, FileDown, Save } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { publicEnv } from '@/lib/env.public';
import {
  finishSaveAction,
  finishUploadAction,
  markEditingAction,
  openForEditingAction,
  startSaveAction,
  startUploadAction,
} from '@/modules/files/actions';
import { FileTypeIcon } from '@/components/data/file-type-icon';
import { uploadScan } from '@/components/upload/upload-scan';
import { DownloadButton } from '@/modules/files/components/files-tools';
import {
  DOCUMENT_FORMATS,
  MAX_DOCUMENT_BYTES,
  type DocumentExtension,
} from '@/modules/files/formats';

/** How long the editor may take to load before the page gives up (its first load is large). */
const LOAD_TIMEOUT_MS = 120_000;
/** Unsaved changes are saved this long after the last save, or after the editing started. */
const AUTOSAVE_MS = 30_000;
const PRESENCE_MS = 60_000;

type EditorMessage = { id?: string; type?: string; payload?: Record<string, unknown> };
type CopyState =
  { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; id: string } | { kind: 'failed' };
type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'conflict' }
  | { kind: 'failed'; message: string };

const NARROW = '(max-width: 767px)';
function subscribeNarrow(onChange: () => void) {
  const query = window.matchMedia(NARROW);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/**
 * The browser editor (ADR-108). The editor is a static site on its own origin, shown in a
 * sandboxed frame; this page fetches the document, hands it over by postMessage, and saves what
 * comes back through the same checked upload as any other file. The frame has no download
 * permission, so the editor's own Save cannot write anywhere: this page saves on its own instead.
 */
export function DocumentEditor({
  id,
  name,
  extension,
  editorOrigin,
  folder,
  canEdit,
  canSaveCopy,
}: {
  id: string;
  name: string;
  extension: DocumentExtension;
  editorOrigin: string;
  folder: string | null;
  canEdit: boolean;
  canSaveCopy: boolean;
}) {
  const narrow = useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
  const frame = useRef<HTMLIFrameElement>(null);
  const pending = useRef(
    new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>(),
  );
  const counter = useRef(0);
  const version = useRef(0);
  const session = useRef<string | null>(null);
  const saving = useRef(false);
  const unsavedRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unsaved, setUnsavedState] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });
  const [others, setOthers] = useState<string[]>([]);
  const [copyState, setCopyState] = useState<CopyState>({ kind: 'idle' });

  const setUnsaved = useCallback((value: boolean) => {
    unsavedRef.current = value;
    setUnsavedState(value);
  }, []);

  const request = useCallback(
    (type: string, payload: Record<string, unknown>, timeoutMs = 60_000) =>
      new Promise<unknown>((resolve, reject) => {
        const target = frame.current?.contentWindow;
        if (!target) return reject(new Error('The editor is not open.'));
        counter.current += 1;
        const messageId = `m${counter.current}`;
        const timer = window.setTimeout(() => {
          pending.current.delete(messageId);
          reject(new Error('The editor did not answer.'));
        }, timeoutMs);
        pending.current.set(messageId, {
          resolve: (value) => {
            window.clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            window.clearTimeout(timer);
            reject(error);
          },
        });
        target.postMessage({ id: messageId, type, payload }, editorOrigin);
      }),
    [editorOrigin],
  );

  const open = useCallback(async () => {
    const opened = await openForEditingAction({ id });
    if (!opened.ok) throw new Error(opened.error.message);
    const response = await fetch(opened.data.url);
    if (!response.ok) throw new Error('The document could not be fetched.');
    const buffer = await response.arrayBuffer();
    await request(
      'document:open-buffer',
      {
        fileName: opened.data.fileName,
        buffer,
        mimeType: DOCUMENT_FORMATS[extension].mimeType,
        readonly: !canEdit,
      },
      LOAD_TIMEOUT_MS,
    );
    version.current = opened.data.version;
    session.current = crypto.randomUUID();
  }, [id, extension, canEdit, request]);

  const save = useCallback(
    async (force = false) => {
      if (!canEdit || saving.current || !session.current) return;
      saving.current = true;
      setSaveState({ kind: 'saving' });
      // Changes made while this save runs mark the document unsaved again.
      setUnsaved(false);
      try {
        const saved = (await request('document:save', {}, LOAD_TIMEOUT_MS)) as { file?: File };
        const file = saved.file;
        if (!(file instanceof Blob)) throw new Error('The editor returned no file.');
        if (file.size > MAX_DOCUMENT_BYTES) {
          throw new Error('This document is now over 15 MB and cannot be saved here.');
        }
        const ticket = await startSaveAction({ id, sizeBytes: file.size });
        if (!ticket.ok) throw new Error(ticket.error.message);
        const sent = await createBrowserClient(
          publicEnv.supabaseUrl,
          publicEnv.supabasePublishableKey,
        )
          .storage.from('documents')
          .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
            contentType: DOCUMENT_FORMATS[extension].mimeType,
          });
        if (sent.error) throw new Error('The upload did not complete.');
        const result = await finishSaveAction({
          id,
          path: ticket.data.path,
          fromVersion: version.current,
          session: session.current,
          force,
        });
        if (!result.ok) {
          setUnsaved(true);
          if (result.error.code === 'CONFLICT') return setSaveState({ kind: 'conflict' });
          return setSaveState({ kind: 'failed', message: result.error.message });
        }
        version.current = result.data.version;
        setSaveState({ kind: 'saved', at: new Date() });
      } catch (error) {
        setUnsaved(true);
        setSaveState({
          kind: 'failed',
          message: error instanceof Error ? error.message : 'The document was not saved.',
        });
      } finally {
        saving.current = false;
      }
    },
    [canEdit, id, extension, request, setUnsaved],
  );

  /**
   * "Save as PDF": the editor turns what is on screen into a PDF, which is added to the library
   * as a new document beside this one, through the same checked upload as any other file. This
   * document itself stays a Word, Excel or PowerPoint file.
   */
  const saveCopyAsPdf = useCallback(async () => {
    setCopyState({ kind: 'saving' });
    const fileName = `${name}.pdf`;
    try {
      const exported = (await request('document:save', { targetExt: 'PDF' }, LOAD_TIMEOUT_MS)) as {
        file?: File;
      };
      const file = exported.file;
      if (!(file instanceof Blob)) throw new Error('The editor returned no file.');
      if (file.size > MAX_DOCUMENT_BYTES) throw new Error('The PDF is over 15 MB.');
      uploadScan.uploading(fileName);
      const ticket = await startUploadAction({ fileName, sizeBytes: file.size });
      if (!ticket.ok) throw new Error(ticket.error.message);
      const sent = await createBrowserClient(
        publicEnv.supabaseUrl,
        publicEnv.supabasePublishableKey,
      )
        .storage.from('documents')
        .uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
          contentType: DOCUMENT_FORMATS.pdf.mimeType,
        });
      if (sent.error) {
        throw new Error('The upload did not complete. Check your connection and try again.');
      }
      uploadScan.scanning(fileName);
      const saved = await finishUploadAction({
        path: ticket.data.path,
        fileName,
        folder: folder ?? '',
      });
      if (!saved.ok) throw new Error(saved.error.message);
      await uploadScan.clean(fileName);
      setCopyState({ kind: 'saved', id: saved.data.id });
    } catch (error) {
      setCopyState({ kind: 'failed' });
      await uploadScan.refused(
        fileName,
        error instanceof Error ? error.message : 'The PDF was not saved.',
      );
    }
  }, [request, name, folder]);

  // Talks to the frame. Messages count only from the editor's origin and from this frame.
  useEffect(() => {
    if (narrow) return;
    let ready = false;
    const waiting = pending.current;
    const timeout = window.setTimeout(() => {
      if (!ready) setLoadError('The editor did not load. Check your connection and try again.');
    }, LOAD_TIMEOUT_MS);

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== editorOrigin || event.source !== frame.current?.contentWindow) return;
      const message = (event.data ?? {}) as EditorMessage;
      if (message.id && waiting.has(message.id)) {
        const handler = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.type === 'document:error') {
          const text = message.payload?.message;
          handler?.reject(new Error(typeof text === 'string' ? text : 'The editor failed.'));
        } else {
          handler?.resolve(message.payload);
        }
        return;
      }
      if (message.type === 'document:ready' && !ready) {
        ready = true;
        open()
          .then(() => setLoading(false))
          .catch((error: unknown) =>
            setLoadError(error instanceof Error ? error.message : 'The document did not open.'),
          );
      } else if (message.type === 'document:dirty-changed' && message.payload?.dirty === true) {
        setUnsaved(true);
      }
    };
    window.addEventListener('message', onMessage);
    // Set the address only once the listener is in place, so the ready message is never missed.
    if (frame.current) {
      const url = new URL('/editor', editorOrigin);
      url.searchParams.set('embed', '1');
      url.searchParams.set('embedOrigin', window.location.origin);
      frame.current.src = url.toString();
    }
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
      for (const handler of waiting.values()) handler.reject(new Error('closed'));
      waiting.clear();
    };
  }, [narrow, editorOrigin, open, setUnsaved]);

  // Saves on its own a little after changes start, and keeps saving while they continue.
  useEffect(() => {
    if (!canEdit || !unsaved || saveState.kind === 'conflict') return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [canEdit, unsaved, saveState, save]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  // Tells others who has the document open, renewed every minute; ends when the page closes.
  useEffect(() => {
    if (!canEdit || narrow || loading) return;
    const mark = (isOpen: boolean) =>
      markEditingAction({ id, open: isOpen }).then((result) => {
        if (result.ok && isOpen) setOthers(result.data.others);
      });
    void mark(true);
    const timer = window.setInterval(() => void mark(true), PRESENCE_MS);
    const leave = () => void mark(false);
    window.addEventListener('pagehide', leave);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [canEdit, narrow, loading, id]);

  const reopenLatest = () => {
    setUnsaved(false);
    window.location.reload();
  };

  return (
    // Fills the space under the app's header: the editor needs a fixed height to lay itself out.
    <div data-full-screen className="-m-4 flex h-[calc(100svh-3.5rem)] flex-col md:-m-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-card px-4 py-2">
        <Link
          href={`/documents/${id}`}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" /> Back
        </Link>
        <FileTypeIcon extension={extension} size="sm" />
        <p className="min-w-0 flex-1 truncate text-sm font-medium">
          {name}.{extension}
          {!canEdit && <span className="ml-2 font-normal text-muted-foreground">View only</span>}
        </p>
        {canEdit && !narrow && (
          <>
            <SaveStatus state={saveState} unsaved={unsaved} others={others} />
            <Button
              size="sm"
              variant={unsaved ? 'default' : 'outline'}
              disabled={loading || saveState.kind === 'saving'}
              onClick={() => void save()}
            >
              <Save aria-hidden /> Save
            </Button>
          </>
        )}
        {canSaveCopy && !narrow && (
          <>
            <CopyStatus state={copyState} />
            <Button
              size="sm"
              variant="outline"
              disabled={loading || copyState.kind === 'saving'}
              onClick={() => void saveCopyAsPdf()}
            >
              <FileDown aria-hidden /> Save as PDF
            </Button>
          </>
        )}
        <DownloadButton id={id} compact />
      </div>
      <div className="relative min-h-0 flex-1">
        {narrow ? (
          <div className="flex h-full items-center justify-center p-6 text-center">
            <div className="max-w-sm">
              <p className="font-medium">Open this document on a larger screen</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Editing needs a tablet or computer. You can download the document from here.
              </p>
            </div>
          </div>
        ) : (
          <>
            <iframe
              ref={frame}
              title={`${name}.${extension}`}
              // No allow-downloads: the editor's own save would otherwise download a copy.
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
              allow="clipboard-read; clipboard-write"
              referrerPolicy="no-referrer"
              className="size-full border-0"
            />
            {(loading || loadError) && (
              <div className="absolute inset-0 flex items-center justify-center bg-background p-6 text-center">
                {loadError ? (
                  <div className="max-w-md" role="alert">
                    <p className="font-medium">The document could not be opened</p>
                    <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
                    <Button className="mt-4" variant="outline" onClick={reopenLatest}>
                      Try again
                    </Button>
                  </div>
                ) : (
                  <p role="status" className="text-sm text-muted-foreground">
                    Opening the editor… The first time can take a little while.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <AlertDialog open={saveState.kind === 'conflict'}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Someone else saved this document</AlertDialogTitle>
            <AlertDialogDescription>
              A newer version was saved while you were editing, so your changes are not saved yet.
              Save yours as the newest version (theirs stays in the version history), or open their
              version and leave your changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={reopenLatest}>
              Open their version
            </Button>
            <Button onClick={() => void save(true)}>Save mine as newest</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CopyStatus({ state }: { state: CopyState }) {
  if (state.kind === 'idle') return null;
  if (state.kind === 'saving') {
    return (
      <span role="status" className="text-xs text-muted-foreground">
        Making a PDF copy…
      </span>
    );
  }
  if (state.kind === 'failed') {
    return (
      <span role="alert" className="text-xs text-destructive-text">
        PDF not saved.
      </span>
    );
  }
  return (
    <span role="status" className="text-xs text-muted-foreground">
      PDF copy saved.{' '}
      <Link
        href={`/documents/${state.id}`}
        className="text-primary underline-offset-4 hover:underline"
      >
        Open it
      </Link>
    </span>
  );
}

function SaveStatus({
  state,
  unsaved,
  others,
}: {
  state: SaveState;
  unsaved: boolean;
  others: string[];
}) {
  const text =
    state.kind === 'saving'
      ? 'Saving…'
      : state.kind === 'failed'
        ? `Not saved: ${state.message}`
        : unsaved
          ? 'Unsaved changes'
          : state.kind === 'saved'
            ? 'All changes saved'
            : null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 text-xs">
      {others.length > 0 && (
        <span className="text-warning-text">
          {others.join(', ')} {others.length === 1 ? 'is' : 'are'} also editing
        </span>
      )}
      {text && (
        <span
          role={state.kind === 'failed' ? 'alert' : 'status'}
          className={state.kind === 'failed' ? 'text-destructive-text' : 'text-muted-foreground'}
        >
          {text}
        </span>
      )}
    </span>
  );
}
