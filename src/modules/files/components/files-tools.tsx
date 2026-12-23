'use client';

import { createBrowserClient } from '@supabase/ssr';
import { Download, FilePlus, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';

import { FileTypeIcon } from '@/components/data/file-type-icon';
import { uploadScan } from '@/components/upload/upload-scan';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { publicEnv } from '@/lib/env.public';
import {
  createDocumentAction,
  deleteDocumentAction,
  finishUploadAction,
  getDownloadUrlAction,
  renameDocumentAction,
  restoreDocumentAction,
  startUploadAction,
} from '@/modules/files/actions';
import { DOCUMENT_FORMATS, MAX_DOCUMENT_BYTES, splitFileName } from '@/modules/files/formats';

/**
 * Adds files to the library. The server issues a one-time ticket for each file, the browser
 * sends the bytes straight to storage with it, and the server then checks what arrived.
 */
export function UploadButton({ folders }: { folders: string[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [folder, setFolder] = useState('');
  const [isPending, startTransition] = useTransition();

  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    const chosen = Array.from(files);
    if (input.current) input.current.value = '';
    startTransition(async () => {
      const storage = createBrowserClient(
        publicEnv.supabaseUrl,
        publicEnv.supabasePublishableKey,
      ).storage.from('documents');
      for (const file of chosen) {
        const parts = splitFileName(file.name);
        if (!parts) {
          await uploadScan.refused(
            file.name,
            'Only Word, Excel, PowerPoint and PDF files can be added to the library.',
          );
          continue;
        }
        if (file.size > MAX_DOCUMENT_BYTES) {
          await uploadScan.refused(file.name, 'Files can be up to 15 MB.');
          continue;
        }
        uploadScan.uploading(file.name);
        const ticket = await startUploadAction({ fileName: file.name, sizeBytes: file.size });
        if (!ticket.ok) {
          await uploadScan.refused(file.name, ticket.error.message);
          continue;
        }
        const sent = await storage.uploadToSignedUrl(ticket.data.path, ticket.data.token, file, {
          contentType: DOCUMENT_FORMATS[parts.extension].mimeType,
        });
        if (sent.error) {
          await uploadScan.refused(
            file.name,
            'The upload did not complete. Check your connection and try again.',
          );
          continue;
        }
        // The finish step checks the file's type and size and scans it before saving it.
        uploadScan.scanning(file.name);
        const saved = await finishUploadAction({
          path: ticket.data.path,
          fileName: file.name,
          folder,
        });
        if (!saved.ok) {
          await uploadScan.refused(file.name, saved.error.message);
          continue;
        }
        await uploadScan.clean(file.name);
        router.refresh();
      }
    });
  };

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Input
          aria-label="Folder for new uploads"
          placeholder="Folder (optional)"
          list="document-folders"
          value={folder}
          maxLength={80}
          onChange={(event) => setFolder(event.target.value)}
          className="h-8 w-44"
        />
        <datalist id="document-folders">
          {folders.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <input
          ref={input}
          id="document-upload"
          type="file"
          multiple
          accept=".docx,.xlsx,.pptx,.pdf"
          className="sr-only"
          onChange={(event) => upload(event.target.files)}
        />
        <Button asChild disabled={isPending}>
          <label htmlFor="document-upload" className="cursor-pointer">
            <Upload aria-hidden /> {isPending ? 'Uploading…' : 'Upload'}
          </label>
        </Button>
      </div>
    </div>
  );
}

export function DownloadButton({
  id,
  version,
  label = 'Download',
  compact = false,
}: {
  id: string;
  version?: number;
  label?: string;
  compact?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  return (
    <>
      <Button
        variant="outline"
        size={compact ? 'sm' : 'default'}
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await getDownloadUrlAction({ id, version });
            if (!result.ok) return setError(result.error.message);
            // A short-lived link from the server; opening it starts the download.
            window.location.assign(result.data.url);
          })
        }
      >
        <Download aria-hidden /> {label}
      </Button>
      {error && (
        <Notice tone="error" role="alert" size="sm" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </>
  );
}

export function ManageDocument({
  id,
  name,
  folder,
  folders,
}: {
  id: string;
  name: string;
  folder: string | null;
  folders: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [nextName, setNextName] = useState(name);
  const [nextFolder, setNextFolder] = useState(folder ?? '');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await renameDocumentAction({ id, name: nextName, folder: nextFolder });
      if (!result.ok) return setError(result.error.fieldErrors?.name?.[0] ?? result.error.message);
      setOpen(false);
      router.refresh();
    });

  const [confirming, setConfirming] = useState(false);
  const remove = () => {
    setConfirming(false);
    startTransition(async () => {
      const result = await deleteDocumentAction({ id });
      if (!result.ok) return setError(result.error.message);
      router.push('/documents');
      router.refresh();
    });
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Pencil aria-hidden /> Rename or move
      </Button>
      <Button
        variant="outline"
        className="text-destructive-text"
        disabled={isPending}
        onClick={() => setConfirming(true)}
      >
        <Trash2 aria-hidden /> Delete
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move “{name}” to the Bin?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves the library for everyone, and nobody can open it while it is in the Bin.
              Someone who manages documents can restore it for 30 days. After that it is removed for
              good.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>
              Move to Bin
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Rename or move</SheetTitle>
            <SheetDescription>
              Changes the name people see and the folder it sits in.
            </SheetDescription>
          </SheetHeader>
          <form
            className="flex flex-1 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <div className="flex flex-col gap-4 px-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="document-name">Name</Label>
                <Input
                  id="document-name"
                  required
                  maxLength={200}
                  value={nextName}
                  onChange={(event) => setNextName(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="document-folder">Folder</Label>
                <Input
                  id="document-folder"
                  list="document-folders-edit"
                  maxLength={80}
                  placeholder="None"
                  value={nextFolder}
                  onChange={(event) => setNextFolder(event.target.value)}
                />
                <datalist id="document-folders-edit">
                  {folders.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
              </div>
              {error && (
                <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
                  {error}
                </Notice>
              )}
            </div>
            <SheetFooter className="flex-row justify-end">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                Save
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}

const BLANK_KINDS = [
  { kind: 'docx', label: 'Word document', hint: 'Letters, forms, notes' },
  { kind: 'xlsx', label: 'Excel workbook', hint: 'Lists, budgets, tables' },
  { kind: 'pptx', label: 'PowerPoint presentation', hint: 'Slides and decks' },
] as const;

/**
 * Starts an empty Word, Excel or PowerPoint file in the library and opens it in the editor.
 * A Word file can later be kept as Word and also saved as a PDF copy from the editor.
 */
export function NewDocumentButton({ folders }: { folders: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<(typeof BLANK_KINDS)[number]['kind']>('docx');
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const create = () =>
    startTransition(async () => {
      setError(null);
      const result = await createDocumentAction({ kind, name, folder });
      if (!result.ok) return setError(result.error.fieldErrors?.name?.[0] ?? result.error.message);
      router.push(`/documents/${result.data.id}/edit`);
    });

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FilePlus aria-hidden /> New
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New document</DialogTitle>
            <DialogDescription>
              Starts an empty file and opens it for editing. A Word document can also be saved as a
              PDF from the editor.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              create();
            }}
          >
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Type</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {BLANK_KINDS.map((option) => (
                  <label
                    key={option.kind}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:bg-accent/60 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 sm:flex-col sm:items-start sm:gap-2"
                  >
                    <input
                      type="radio"
                      name="document-kind"
                      value={option.kind}
                      checked={kind === option.kind}
                      onChange={() => setKind(option.kind)}
                      className="sr-only"
                    />
                    <FileTypeIcon extension={option.kind} size="sm" />
                    <span className="flex flex-col">
                      <span className="font-medium">{option.label}</span>
                      <span className="text-xs text-muted-foreground">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-document-name">Name</Label>
                <Input
                  id="new-document-name"
                  required
                  autoFocus
                  maxLength={200}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-document-folder">Folder</Label>
                <Input
                  id="new-document-folder"
                  list="document-folders-new"
                  maxLength={80}
                  placeholder="None"
                  value={folder}
                  onChange={(event) => setFolder(event.target.value)}
                />
                <datalist id="document-folders-new">
                  {folders.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
              </div>
            </div>
            {error && (
              <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
                {error}
              </Notice>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? 'Creating…' : 'Create and open'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Brings a document back from the Bin (ADR-110). */
export function RestoreDocumentButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        size="sm"
        disabled={isPending}
        aria-label={`Restore ${name}`}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await restoreDocumentAction({ id });
            if (!result.ok) return setError(result.error.message);
            router.refresh();
          })
        }
      >
        <RotateCcw aria-hidden /> {isPending ? 'Restoring…' : 'Restore'}
      </Button>
      {error && (
        <Notice
          tone="error"
          role="alert"
          size="sm"
          className="max-w-56"
          onDismiss={() => setError(null)}
        >
          {error}
        </Notice>
      )}
    </div>
  );
}
