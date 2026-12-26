'use client';

import { FileText, Paperclip, Send, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { Dialog } from 'radix-ui';
import { useEffect, useRef, useState, useTransition, type KeyboardEvent } from 'react';

import { MeroOrb } from '@/components/motion/mero-orb';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';

import { cn } from '@/lib/utils';
import { MEROAI_ASK_EVENT } from '@/modules/search/components/command-bar';

import { askAssistantAction } from '../actions';
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENT_BYTES } from '../attachments';
import { MAX_HISTORY, MAX_PROMPT_LENGTH } from '../schemas';
import type { AssistantArtifact } from '../types';
import { ArtifactCard } from './artifact-cards';
import { MeroAiLauncher } from './meroai-launcher';

/** Shown while a request runs; mounted per request, so its clock starts at zero each time. */
function Working() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="mr-4 flex w-fit items-center gap-2.5 rounded-full border bg-card py-1 pr-4 pl-1 text-sm text-muted-foreground shadow-sm">
      <MeroOrb size={28} state="thinking" />
      <span>{seconds < 6 ? 'MeroAI is thinking…' : `Still working… ${seconds}s`}</span>
    </div>
  );
}

type Chip = 'follow_up' | 'task' | 'overdue' | 'invoice' | 'roster' | 'document' | 'next';

/** Ready-made questions: wrapped under the greeting, then one scrolling row above the box. */
function Suggestions({
  chips,
  onPick,
  disabled,
  className,
}: {
  chips: { key: Chip; label: string }[];
  onPick: (key: Chip) => void;
  disabled: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex gap-1.5', className)}>
      {chips.map((chip) => (
        <Button
          key={chip.key}
          type="button"
          variant="outline"
          size="xs"
          className="shrink-0 rounded-full"
          onClick={() => onPick(chip.key)}
          disabled={disabled}
        >
          {chip.label}
        </Button>
      ))}
    </div>
  );
}

type Message = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  fileName?: string;
  artifact?: AssistantArtifact | null;
  failed?: boolean;
};

export type AssistantAbilities = {
  invoices: boolean;
  rosters: boolean;
  contacts: boolean;
  nextActions: boolean;
  saveNotes: boolean;
  /** tasks.manage: new tasks from MeroAI, and Done in its task lists. */
  tasks: boolean;
  /** tasks.view: "what is overdue?". */
  reviewTasks: boolean;
};

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CONTACT_PAGE = new RegExp(`^/contacts/(${UUID})`, 'i');
const OPPORTUNITY_PAGE = new RegExp(`^/opportunities/(${UUID})`, 'i');
const FULL_SCREEN_PAGE = new RegExp(`^/documents/${UUID}/edit`, 'i');
/** With Ctrl (⌘ on a Mac), opens and closes MeroAI from anywhere. */
const SHORTCUT = '.';

/** The record on screen, so "this contact" means something. Ids only ever leave the page. */
function pageContext(pathname: string): { contactId?: string; opportunityId?: string } {
  const contact = CONTACT_PAGE.exec(pathname)?.[1];
  if (contact) return { contactId: contact };
  const opportunity = OPPORTUNITY_PAGE.exec(pathname)?.[1];
  return opportunity ? { opportunityId: opportunity } : {};
}

/** How long the window takes to fold back into the launcher (`.meroai-window` in globals.css). */
const CLOSE_MS = 380;

/**
 * The AI assistant (ADR-074): a chat window that grows out of the launcher at the bottom right of
 * every page and folds back into it (ADR-107, ADR-147). It never blocks the page, so the person can
 * read or work beside it. It asks, shows a preview card, and the person approves or discards.
 * Conversations live only in this window: nothing is stored, and closing the browser tab forgets
 * them.
 */
export function AssistantChat({
  abilities,
  contactLabel,
  currentUserId,
}: {
  abilities: AssistantAbilities;
  contactLabel: string;
  currentUserId: string;
}) {
  const pathname = usePathname();
  const context = pageContext(pathname);
  // The document editor fills the screen and keeps its own controls in that corner.
  const hidden = FULL_SCREEN_PAGE.test(pathname);
  const [open, setOpenState] = useState(false);
  const shown = open && !hidden;
  // The window stays in the page while it folds away, so opening it again part-way turns it round
  // from where it is.
  const [mounted, setMounted] = useState(false);
  if (shown && !mounted) setMounted(true);
  useEffect(() => {
    if (shown) return;
    const timer = window.setTimeout(() => setMounted(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  // An answer that arrived while the window was closed, shown as a dot on the launcher.
  const [unseen, setUnseen] = useState(false);
  const openRef = useRef(false);
  const setOpen = (next: boolean) => {
    openRef.current = next;
    setOpenState(next);
    if (next) setUnseen(false);
  };
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nextId = useRef(1);
  const fileInput = useRef<HTMLInputElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Only the conversation moves: scrolling into view would move the page behind it too.
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' });
  }, [messages, pending]);

  useEffect(() => {
    if (hidden) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== SHORTCUT || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      event.preventDefault();
      setOpen(!openRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden]);

  // A question typed into the command bar (ADR-115) opens the window and is asked here, where
  // the answer and any preview card appear as if it had been typed in the box.
  const sendRef = useRef<(text: string) => void>(() => undefined);
  useEffect(() => {
    if (hidden) return;
    const onAsk = (event: Event) => {
      const prompt = (event as CustomEvent<{ prompt?: unknown }>).detail?.prompt;
      if (typeof prompt !== 'string' || !prompt.trim()) return;
      setOpen(true);
      sendRef.current(prompt.slice(0, MAX_PROMPT_LENGTH));
    };
    window.addEventListener(MEROAI_ASK_EVENT, onAsk);
    return () => window.removeEventListener(MEROAI_ASK_EVENT, onAsk);
  }, [hidden]);

  const send = (text: string, attachment: File | null = file) => {
    const trimmed = text.trim();
    if (!trimmed || pending) return;
    const history = messages
      .filter((message) => !message.failed && message.text)
      .slice(-MAX_HISTORY)
      .map((message) => ({
        role: message.role === 'user' ? ('user' as const) : ('model' as const),
        text: message.text.slice(0, MAX_PROMPT_LENGTH),
      }));
    setMessages((current) => [
      ...current,
      { id: nextId.current++, role: 'user', text: trimmed, fileName: attachment?.name },
    ]);
    setPrompt('');
    setFile(null);
    if (fileInput.current) fileInput.current.value = '';

    startTransition(async () => {
      // On the Roster page, "the roster" means the week on screen (its date is in the address).
      const onRoster = pathname === '/roster';
      const rosterDate = onRoster
        ? (new URLSearchParams(window.location.search).get('date') ?? undefined)
        : undefined;
      const result = await askAssistantAction({
        prompt: trimmed,
        context: {
          ...context,
          ...(onRoster ? { viewingRoster: true } : {}),
          ...(rosterDate && /^\d{4}-\d{2}-\d{2}$/.test(rosterDate) ? { rosterDate } : {}),
        },
        history,
        ...(attachment ? { file: attachment } : {}),
      });
      setMessages((current) => [
        ...current,
        result.ok
          ? {
              id: nextId.current++,
              role: 'assistant',
              text: result.data.reply,
              artifact: result.data.artifact,
            }
          : {
              id: nextId.current++,
              role: 'assistant',
              text: result.error.fieldErrors?.file?.[0] ?? result.error.message,
              failed: true,
            },
      ]);
      if (!openRef.current) setUnseen(true);
    });
  };

  useEffect(() => {
    sendRef.current = (text: string) => send(text, null);
  });

  const prefill = (text: string) => {
    setPrompt(text);
    requestAnimationFrame(() => {
      textInput.current?.focus();
      textInput.current?.setSelectionRange(text.length, text.length);
    });
  };

  const chooseFile = (chosen: File | undefined) => {
    setFileError(null);
    if (!chosen) return;
    if (chosen.size > MAX_ATTACHMENT_BYTES) {
      setFileError('Attach a file of 4 MB or less.');
      return;
    }
    setFile(chosen);
    if (!prompt.trim()) {
      setPrompt(
        'Summarise this document: the key dates, action items, and any risks or unusual terms.',
      );
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(prompt);
    }
  };

  const onContact = Boolean(context.contactId);
  const chips: { key: Chip; label: string }[] = [
    ...(abilities.contacts ? [{ key: 'follow_up' as const, label: 'Draft follow-up' }] : []),
    ...(abilities.tasks ? [{ key: 'task' as const, label: 'New task' }] : []),
    ...(abilities.reviewTasks ? [{ key: 'overdue' as const, label: 'Overdue tasks' }] : []),
    ...(abilities.invoices ? [{ key: 'invoice' as const, label: 'Create invoice' }] : []),
    ...(abilities.rosters ? [{ key: 'roster' as const, label: 'Build roster' }] : []),
    { key: 'document', label: 'Summarise document' },
    ...(abilities.nextActions ? [{ key: 'next' as const, label: 'Next best actions' }] : []),
  ];
  const runChip = (key: Chip) => {
    if (key === 'follow_up') {
      if (onContact)
        send(`Draft a friendly follow-up email to this ${contactLabel.toLowerCase()}.`);
      else prefill('Draft a friendly follow-up email to ');
    } else if (key === 'task') {
      prefill(
        context.contactId || context.opportunityId
          ? 'Create a task for this record to '
          : 'Create a task to ',
      );
    } else if (key === 'overdue') {
      send('Summarise my overdue tasks.');
    } else if (key === 'invoice') {
      prefill(onContact ? 'Create an invoice for this contact for ' : 'Create an invoice for ');
    } else if (key === 'roster') {
      prefill('Build next week’s roster: ');
    } else if (key === 'document') {
      fileInput.current?.click();
    } else {
      send('What should I focus on next?');
    }
  };

  return (
    <Dialog.Root open={shown} onOpenChange={setOpen} modal={false}>
      {!hidden && (
        <Dialog.Trigger asChild>
          <MeroAiLauncher
            state={pending ? 'thinking' : 'idle'}
            attention={unseen}
            open={open}
            shortcut={SHORTCUT}
          />
        </Dialog.Trigger>
      )}
      {mounted && (
        <Dialog.Portal forceMount>
          <Dialog.Content
            forceMount
            className="meroai-window print:hidden"
            // The page beside the window stays in use: only the launcher, Escape or the shortcut
            // closes it.
            onInteractOutside={(event) => event.preventDefault()}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              log.current?.scrollTo({ top: log.current.scrollHeight });
              // On a touch screen, focusing the box would throw the keyboard over the window.
              const touch = window.matchMedia('(pointer: coarse)').matches;
              (touch ? log : textInput).current?.focus({ preventScroll: true });
            }}
            onClick={(event) => {
              // On a phone the window covers the page, so following a link closes it.
              if (
                event.target instanceof Element &&
                event.target.closest('a[href]') &&
                window.matchMedia('(width < 40rem)').matches
              )
                setOpen(false);
            }}
          >
            <span aria-hidden className="meroai-window-shadow">
              <span className="meroai-window-shell meroai-surface" />
              <svg viewBox="0 0 46 20" className="meroai-window-tail">
                <path d="M0 0C18 1 32 6 37 20C37 12 39 5 44 0Z" />
              </svg>
            </span>
            <div className="meroai-window-body">
              <header className="flex items-center gap-3 border-b px-4 py-3">
                <span className="grid size-12 shrink-0 place-items-center rounded-full border bg-card shadow-sm">
                  <MeroOrb size={19} state={pending ? 'thinking' : 'idle'} />
                </span>
                <div className="min-w-0">
                  <Dialog.Title className="text-base leading-tight font-semibold">
                    <span className="meroai-text">MeroAI</span>
                  </Dialog.Title>
                  <Dialog.Description className="text-xs text-muted-foreground">
                    Drafts only. Nothing is saved or sent until you approve it.
                  </Dialog.Description>
                </div>
              </header>

              <div
                ref={log}
                tabIndex={-1}
                className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 outline-none"
                aria-live="polite"
              >
                {messages.length === 0 && (
                  <div className="my-auto flex flex-col items-center gap-4 py-2 text-center">
                    <MeroOrb size={112} state={pending ? 'thinking' : 'idle'} />
                    <div className="flex flex-col gap-1">
                      <p className="text-lg font-semibold tracking-tight">
                        Hi, I’m <span className="meroai-text">MeroAI</span>
                      </p>
                      <p className="max-w-xs text-sm text-balance text-muted-foreground">
                        Ask in your own words, or start with one of these.
                      </p>
                      {onContact && (
                        <p className="text-xs text-muted-foreground">
                          I can see which {contactLabel.toLowerCase()} you have open.
                        </p>
                      )}
                    </div>
                    <Suggestions
                      chips={chips}
                      onPick={runChip}
                      disabled={pending}
                      className="flex-wrap justify-center"
                    />
                  </div>
                )}
                {messages.map((message) =>
                  message.role === 'user' ? (
                    <div
                      key={message.id}
                      className="meroai-message ml-8 flex flex-col items-end gap-1"
                    >
                      <p className="rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-line text-primary-foreground">
                        {message.text}
                      </p>
                      {message.fileName && (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <FileText className="size-3" aria-hidden /> {message.fileName}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div
                      key={message.id}
                      className="meroai-message mr-4 flex flex-col items-start gap-2"
                    >
                      {message.failed ? (
                        <Notice tone="error" role="alert">
                          {message.text}
                        </Notice>
                      ) : (
                        <p className="rounded-2xl rounded-bl-md bg-muted px-3.5 py-2 text-sm whitespace-pre-line">
                          {message.text}
                        </p>
                      )}
                      {message.artifact && (
                        <div className="w-full min-w-0">
                          <ArtifactCard
                            artifact={message.artifact}
                            canSaveNotes={abilities.saveNotes}
                            canCompleteTasks={abilities.tasks}
                            currentUserId={currentUserId}
                          />
                        </div>
                      )}
                    </div>
                  ),
                )}
                {pending && <Working />}
              </div>

              <div className="flex flex-col gap-2 border-t p-3">
                {messages.length > 0 && (
                  <Suggestions
                    chips={chips}
                    onPick={runChip}
                    disabled={pending}
                    className="-mx-3 overflow-x-auto px-3 pb-1"
                  />
                )}
                {file && (
                  <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-2 py-1 text-xs">
                    <span className="flex min-w-0 items-center gap-1">
                      <FileText className="size-3 shrink-0" aria-hidden />
                      <span className="truncate">{file.name}</span>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Remove the file"
                      onClick={() => {
                        setFile(null);
                        if (fileInput.current) fileInput.current.value = '';
                      }}
                    >
                      <X aria-hidden />
                    </Button>
                  </div>
                )}
                {fileError && (
                  <Notice tone="error" role="alert" size="sm" onDismiss={() => setFileError(null)}>
                    {fileError}
                  </Notice>
                )}
                <form
                  className="flex items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    send(prompt);
                  }}
                >
                  <input
                    ref={fileInput}
                    type="file"
                    accept={ATTACHMENT_ACCEPT}
                    className="hidden"
                    onChange={(event) => chooseFile(event.target.files?.[0])}
                  />
                  <div className="meroai-composer">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="rounded-full"
                      aria-label="Attach a document"
                      title="Attach a PDF, image or text file (up to 4 MB)"
                      onClick={() => fileInput.current?.click()}
                      disabled={pending}
                    >
                      <Paperclip aria-hidden />
                    </Button>
                    <textarea
                      ref={textInput}
                      value={prompt}
                      onChange={(event) => setPrompt(event.target.value)}
                      onKeyDown={onKeyDown}
                      placeholder="Ask MeroAI…"
                      aria-label="Ask MeroAI"
                      maxLength={MAX_PROMPT_LENGTH}
                      rows={1}
                    />
                  </div>
                  <ActionButton
                    type="submit"
                    size="icon"
                    className="meroai-button size-11 rounded-full"
                    aria-label="Send"
                    disabled={pending}
                    reason={!prompt.trim() && 'Type a message first'}
                  >
                    <Send aria-hidden />
                  </ActionButton>
                </form>
                <p className="text-center text-[11px] text-muted-foreground">
                  AI can be wrong. Check every draft before you approve it.
                </p>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      )}
    </Dialog.Root>
  );
}
