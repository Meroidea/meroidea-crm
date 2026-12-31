'use client';

import { createBrowserClient } from '@supabase/ssr';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  CheckCheck,
  Clock,
  Lock,
  MessageSquareText,
  Paperclip,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useOptimistic, useRef, useState, useTransition, type ReactNode } from 'react';

import { ErrorNote } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { uploadScan } from '@/components/upload/upload-scan';
import { authCookieOptions } from '@/lib/auth-cookies';
import { publicEnv } from '@/lib/env.public';
import { BLOCKED_PREFIX } from '@/lib/upload-problem';
import type { StoredCompose } from '@/modules/social/email-doc';
import { cn } from '@/lib/utils';
import {
  mediaReplyAction,
  noteAction,
  replyAction,
  retryReplyAction,
  startMediaUploadAction,
} from '@/modules/social/actions';

import { ArticlePicker } from '@/modules/kb/components/article-picker';

import { findCanned } from '../canned';
import { receiptLabel } from '../channel-conventions';
import type { StoredAttachment } from '../media';
import type { SocialPlatform } from '../providers/types';
import { EmailMessage, type EmailParties } from './email-message';
import { requestEmailReply } from './email-reply-box';
import { Attachment } from './message-attachment';
import { CHANNEL_TINT } from './platform-badge';
import { PresenceNote, useConversationPresence, type PresenceSetup } from './conversation-presence';

/** A message as the thread shows it; times arrive already in the business's timezone. */
export type ThreadItem = {
  id: string;
  /** `note`: a private note between colleagues, never sent (ADR-068). */
  direction: 'inbound' | 'outbound' | 'note';
  body: string | null;
  attachments: StoredAttachment[];
  sentAtLabel: string;
  status: string;
  error: string | null;
  sentByName: string | null;
  /** Emoji put on it in the platform's app (ADR-128). */
  reactions?: { by: 'customer' | 'business'; emoji: string }[];
  /** Its sender took it back: only that is shown. */
  unsent?: boolean;
  /** Email (ADR-070): the sender failed DKIM and DMARC, so their address may be forged. */
  unverified?: boolean;
  /** Email: sent by a machine (an auto-reply or a bounce). */
  automated?: boolean;
  /** Email written in Compose (ADR-090): recipients and formatting. */
  composed?: StoredCompose | null;
  /** Email (ADR-091): who else Reply all copies in, the thread's person and the inbox left out. */
  replyAllCc?: string[];
};

const STATUS_ICONS: Record<string, typeof Check> = {
  sending: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
};

/**
 * The open conversation: its messages and the reply box. A reply appears at once as "Sending…"
 * (optimistic), then the server's own record replaces it: sent, delivered and read as receipts
 * arrive, or failed with the platform's reason and a Retry button.
 */
export function ThreadView({
  conversationId,
  messages,
  platform,
  platformLabel,
  canReply,
  blockedReason,
  humanAgent,
  maxChars,
  extra,
  textReply = true,
  attach = null,
  canned = [],
  presence = null,
  articles = false,
  email = null,
  emailReply = null,
}: {
  conversationId: string;
  messages: ThreadItem[];
  /** The channel, for its colours and its words for receipts (ADR-073). */
  platform: SocialPlatform;
  platformLabel: string;
  canReply: boolean;
  blockedReason: string | null;
  humanAgent: boolean;
  maxChars: number;
  /** Shown under the reply box: WhatsApp's template sender. */
  extra?: ReactNode;
  /** False when only `extra` may be sent (WhatsApp after 24 hours): no free-text box. */
  textReply?: boolean;
  /**
   * What files the platform takes in a reply (type → largest size), and whether words may go
   * with one in the same message (WhatsApp only; elsewhere they follow as a second reply).
   */
  attach?: { limits: Record<string, number>; captions: boolean; platformLabel: string } | null;
  /** Saved replies, placeholders already filled in for this customer and agent. */
  canned?: { id: string; title: string; shortcut: string | null; body: string; shared: boolean }[];
  /** Who else is on this conversation (Realtime Presence); null without it. */
  presence?: PresenceSetup | null;
  /** Whether help articles can be linked from the reply box (ADR-071). */
  articles?: boolean;
  /** Email (ADR-087): show each message as an email between these two, not as a bubble. */
  email?: EmailParties | null;
  /** Email (ADR-091): the formatted reply box, in place of the plain one. */
  emailReply?: ReactNode;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [body, setBody] = useState('');
  const [note, setNote] = useState('');
  const [picker, setPicker] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const others = useConversationPresence(presence, conversationId, typing);
  // "Typing" while keys are pressed, and for a few seconds after.
  const markTyping = () => {
    setTyping(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setTyping(false), 4000);
  };
  useEffect(() => () => clearTimeout(typingTimer.current), []);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const focusReply = () => {
    if (emailReply) {
      setMode('reply');
      requestEmailReply({ cc: [] });
      return;
    }
    setMode('reply');
    setPicker(null);
    // The box exists once the reply tab is shown; wait a frame for it.
    requestAnimationFrame(() => {
      replyBox.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      replyBox.current?.focus();
    });
  };
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [shown, addOptimistic] = useOptimistic(messages, (current, reply: ThreadItem) => [
    ...current,
    reply,
  ]);
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [shown.length]);

  const send = (text: string) =>
    startTransition(async () => {
      setError(null);
      addOptimistic({
        id: `pending-${Date.now()}`,
        direction: 'outbound',
        body: text,
        attachments: [],
        sentAtLabel: 'Just now',
        status: 'sending',
        error: null,
        sentByName: 'You',
      });
      setBody('');
      const result = await replyAction({ conversationId, body: text });
      if (!result.ok) {
        setError(result.error.message);
        // A refused reply that reached the provider is kept as failed, with Retry.
        if (result.error.code === 'VALIDATION') setBody(text);
      }
      router.refresh();
    });

  const saveNote = (text: string) =>
    startTransition(async () => {
      setError(null);
      addOptimistic({
        id: `pending-${Date.now()}`,
        direction: 'note',
        body: text,
        attachments: [],
        sentAtLabel: 'Just now',
        status: 'sent',
        error: null,
        sentByName: 'You',
      });
      setNote('');
      setTyping(false);
      const result = await noteAction({ conversationId, body: text });
      if (!result.ok) {
        setError(result.error.message);
        setNote(text);
      }
      router.refresh();
    });

  /** Puts a saved reply into the box: in place of a typed "/shortcut", or after what is there. */
  const insertCanned = (text: string) => {
    const current = mode === 'note' ? note : body;
    const next = current.startsWith('/') ? text : current ? `${current.trimEnd()}\n${text}` : text;
    if (mode === 'note') setNote(next);
    else setBody(next);
    setPicker(null);
  };
  const onComposerChange = (value: string) => {
    if (mode === 'note') setNote(value);
    else setBody(value);
    markTyping();
    // "/" at the start looks up saved replies by shortcut or title.
    if (canned.length > 0 && value.startsWith('/') && !value.includes('\n')) {
      setPicker(value.slice(1));
    } else if (picker !== null && !value.startsWith('/')) {
      setPicker(null);
    }
  };
  const matches = picker === null ? [] : findCanned(canned, picker).slice(0, 8);

  const chooseFile = (chosen: File | null) => {
    setError(null);
    if (!chosen || !attach) return setFile(null);
    const limit = attach.limits[chosen.type];
    if (!limit) {
      setError(`${attach.platformLabel} does not take this kind of file from here.`);
    } else if (chosen.size > limit) {
      setError(
        `${attach.platformLabel} takes files of this kind up to ${Math.round(limit / 1048576)} MB.`,
      );
    } else {
      setFile(chosen);
      return;
    }
    if (fileInput.current) fileInput.current.value = '';
  };

  /**
   * Sends the attached file (ADR-067): the server hands out a one-time ticket for a path it
   * chose, the browser uploads straight to private storage, and the server checks the file
   * before sending it. Words go with it on WhatsApp, as a second reply elsewhere.
   */
  const sendFile = (chosen: File, text: string) =>
    startTransition(async () => {
      setError(null);
      const kind = chosen.type.startsWith('image/')
        ? 'image'
        : chosen.type.startsWith('video/')
          ? 'video'
          : chosen.type.startsWith('audio/')
            ? 'audio'
            : 'file';
      addOptimistic({
        id: `pending-${Date.now()}`,
        direction: 'outbound',
        body: attach?.captions ? text || null : null,
        attachments: [{ type: kind, state: 'pending' }],
        sentAtLabel: 'Just now',
        status: 'sending',
        error: null,
        sentByName: 'You',
      });
      setFile(null);
      setBody('');
      if (fileInput.current) fileInput.current.value = '';
      uploadScan.uploading(chosen.name);
      const ticket = await startMediaUploadAction({
        conversationId,
        fileName: chosen.name,
        mimeType: chosen.type,
        size: chosen.size,
      });
      if (!ticket.ok) {
        setError('The file was not sent.');
        setBody(text);
        await uploadScan.refused(chosen.name, ticket.error.message);
        return router.refresh();
      }
      const storage = createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
        cookieOptions: authCookieOptions,
      }).storage.from('social-media');
      const uploaded = await storage.uploadToSignedUrl(
        ticket.data.path,
        ticket.data.token,
        chosen,
        {
          contentType: chosen.type,
        },
      );
      if (uploaded.error) {
        setError('The file was not sent.');
        setBody(text);
        await uploadScan.refused(
          chosen.name,
          'The upload did not complete. Check your connection and try again.',
        );
        return router.refresh();
      }
      // Sending checks the file's type and size and scans it before it leaves for the channel.
      uploadScan.scanning(chosen.name);
      const sent = await mediaReplyAction({
        conversationId,
        path: ticket.data.path,
        mimeType: chosen.type,
        fileName: chosen.name,
        caption: attach?.captions ? text || undefined : undefined,
      });
      if (!sent.ok && sent.error.message.startsWith(BLOCKED_PREFIX)) {
        setError('The file was not sent.');
        await uploadScan.refused(chosen.name, sent.error.message);
      } else if (!sent.ok) {
        uploadScan.clear();
        setError(sent.error.message);
      } else {
        void uploadScan.clean(chosen.name);
      }
      if (sent.ok && text && !attach?.captions) {
        const words = await replyAction({ conversationId, body: text });
        if (!words.ok) setError(words.error.message);
      }
      router.refresh();
    });

  const submit = () => {
    setPicker(null);
    if (mode === 'note') {
      const text = note.trim();
      if (text) saveNote(text);
      return;
    }
    const text = body.trim();
    setTyping(false);
    if (file) sendFile(file, text);
    else if (text) send(text);
  };
  const replyOpen = textReply && !blockedReason;

  const retry = (messageId: string) =>
    startTransition(async () => {
      setError(null);
      const result = await retryReplyAction({ messageId });
      if (!result.ok) setError(result.error.message);
      router.refresh();
    });

  return (
    // Email keeps its reply box in view and scrolls the messages above it.
    <div className={cn('flex flex-1 flex-col gap-3', email && 'min-h-0')}>
      <ol
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto pr-1 lg:min-h-24',
          email ? 'gap-3' : 'gap-2',
        )}
        aria-label="Messages"
        aria-live="polite"
      >
        {shown.length === 0 && (
          <li className="text-sm text-muted-foreground">
            No messages yet. Write the first one below.
          </li>
        )}
        {shown.map((message, index) => {
          if (email && message.direction !== 'note') {
            return (
              <li key={message.id}>
                <EmailMessage
                  message={message}
                  parties={email}
                  // A long thread opens at its last three emails; older ones start folded.
                  folded={index < shown.length - 3}
                  // No reply box (a thread in the Bin, email not set up): nothing to reply with.
                  canReply={canReply && Boolean(emailReply)}
                  busy={isPending}
                  onReply={focusReply}
                  onReplyAll={
                    emailReply && message.replyAllCc && message.replyAllCc.length > 0
                      ? () => {
                          setMode('reply');
                          requestEmailReply({ cc: message.replyAllCc ?? [] });
                        }
                      : undefined
                  }
                  onRetry={retry}
                />
              </li>
            );
          }
          if (message.direction === 'note') {
            return (
              <li key={message.id} className="flex flex-col items-stretch gap-1 px-2 sm:px-8">
                <div
                  className={cn(
                    'flex flex-col gap-1 rounded-xl border border-warning-border bg-warning/10 px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap',
                    message.id.startsWith('pending-') && 'opacity-70',
                  )}
                  data-sensitive
                >
                  <span className="flex items-center gap-1 text-xs font-medium text-warning-text">
                    <Lock aria-hidden className="size-3" /> Private note, not sent to the customer
                  </span>
                  <span>{message.body}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {message.sentByName ?? 'A colleague'}, {message.sentAtLabel}
                </p>
              </li>
            );
          }
          const outbound = message.direction === 'outbound';
          const statusLabel = receiptLabel(platform, message.status);
          const StatusIcon = STATUS_ICONS[message.status];
          return (
            <li
              key={message.id}
              className={cn('flex flex-col gap-1', outbound ? 'items-end' : 'items-start')}
            >
              <div
                className={cn(
                  'flex max-w-[85%] flex-col gap-2 rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap',
                  outbound ? cn(CHANNEL_TINT[platform], 'text-foreground') : 'border bg-card',
                  message.status === 'sending' && 'opacity-70',
                  message.status === 'failed' &&
                    'border border-destructive bg-destructive/10 text-foreground',
                )}
                data-sensitive
              >
                {message.unsent && (
                  <span className="text-muted-foreground italic">
                    {outbound ? 'Your business' : 'The customer'} unsent this message
                  </span>
                )}
                {message.body && <span>{message.body}</span>}
                {message.attachments.map((attachment, index) => (
                  <Attachment
                    key={index}
                    messageId={message.id}
                    index={index}
                    attachment={attachment}
                    platformLabel={platformLabel}
                  />
                ))}
              </div>
              {message.reactions && message.reactions.length > 0 && (
                <ul aria-label="Reactions" className="-mt-2 flex gap-1 px-2" data-sensitive>
                  {message.reactions.map((reaction) => {
                    const who = reaction.by === 'customer' ? 'the customer' : 'your business';
                    return (
                      <li
                        key={reaction.by}
                        title={`Reaction from ${who}`}
                        className="rounded-full border bg-card px-1.5 text-sm leading-6"
                      >
                        {reaction.emoji}
                        <span className="sr-only"> from {who}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p
                className={cn(
                  'flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground',
                  outbound && 'justify-end text-right',
                )}
              >
                {outbound ? (
                  <span>{message.sentByName ?? `from the ${platformLabel} app`}</span>
                ) : (
                  <span>{platformLabel}</span>
                )}
                <span>{message.sentAtLabel}</span>
                {message.unverified && (
                  <span
                    className="rounded border border-warning-border bg-warning/10 px-1 text-warning-text"
                    title="This email did not pass the sender checks (DKIM or DMARC), so the address it came from may be forged. It is not linked to a contact automatically."
                  >
                    Sender not verified
                  </span>
                )}
                {message.automated && <span>automatic message</span>}
                {statusLabel && StatusIcon && (
                  <span className="flex items-center gap-0.5">
                    <StatusIcon
                      aria-hidden
                      className={cn('size-3', message.status === 'read' && 'text-primary')}
                    />
                    {statusLabel}
                  </span>
                )}
                {message.status === 'failed' && (
                  <span className="flex items-center gap-1 text-destructive-text">
                    <AlertTriangle aria-hidden className="size-3" /> Not sent
                    {message.error ? `: ${message.error}` : ''}
                    {canReply && (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto p-0 text-xs"
                        disabled={isPending}
                        onClick={() => retry(message.id)}
                      >
                        <RotateCcw aria-hidden className="size-3" /> Retry
                      </Button>
                    )}
                  </span>
                )}
              </p>
            </li>
          );
        })}
        <li ref={end} aria-hidden />
      </ol>

      {canReply && <PresenceNote others={others} members={presence?.members ?? []} />}
      {canReply && (
        <div
          className={cn(
            'flex flex-col gap-2 rounded-xl border bg-card p-3',
            // A long reply (MeroAI open, Cc, files) scrolls inside its box, not over the page.
            email && 'lg:min-h-0 lg:overflow-y-auto',
          )}
        >
          <div role="tablist" aria-label="What to write" className="flex gap-1.5">
            <Button
              type="button"
              role="tab"
              aria-selected={mode === 'reply'}
              variant="ghost"
              size="sm"
              className="choice-chip"
              onClick={() => {
                setMode('reply');
                setPicker(null);
              }}
            >
              <Send aria-hidden /> Reply
            </Button>
            <Button
              type="button"
              role="tab"
              aria-selected={mode === 'note'}
              variant="ghost"
              size="sm"
              className="choice-chip"
              onClick={() => {
                setMode('note');
                setPicker(null);
              }}
            >
              <Lock aria-hidden /> Private note
            </Button>
          </div>
          {mode === 'reply' && replyOpen && emailReply ? (
            emailReply
          ) : mode === 'reply' && !replyOpen ? (
            <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
              {blockedReason ?? 'Send an approved template below.'} You can still leave a private
              note for colleagues.
            </p>
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              {mode === 'reply' && file && (
                <p className="flex w-fit max-w-full items-center gap-2 rounded-lg border bg-muted/40 px-2 py-1 text-sm">
                  <Paperclip aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{file.name}</span>
                  <button
                    type="button"
                    className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                    aria-label="Remove the attachment"
                    onClick={() => chooseFile(null)}
                  >
                    <X aria-hidden className="size-3.5" />
                  </button>
                </p>
              )}
              <div className="relative">
                <Textarea
                  ref={replyBox}
                  aria-label={
                    mode === 'note' ? 'Private note for colleagues' : 'Reply to the customer'
                  }
                  placeholder={
                    mode === 'note'
                      ? 'Only your colleagues see this note…'
                      : file
                        ? attach?.captions
                          ? 'Add a caption (optional)…'
                          : 'Add words to send after the file (optional)…'
                        : canned.length > 0
                          ? 'Write your reply, or type / for a saved reply…'
                          : 'Write your reply…'
                  }
                  rows={2}
                  required={mode === 'note' || !file}
                  maxLength={mode === 'note' ? 4000 : maxChars}
                  value={mode === 'note' ? note : body}
                  className={cn(mode === 'note' && 'border-warning-border bg-warning/5')}
                  onChange={(event) => onComposerChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && picker !== null) {
                      event.preventDefault();
                      setPicker(null);
                      return;
                    }
                    if (event.key === 'Enter' && picker !== null && matches[0]) {
                      event.preventDefault();
                      insertCanned(matches[0].body);
                      return;
                    }
                    // Enter sends, Shift+Enter starts a new line, as in the platforms' own apps.
                    if (
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                />
                {picker !== null && (
                  <ul
                    aria-label="Saved replies"
                    className="absolute bottom-full left-0 z-10 mb-1 max-h-64 w-full overflow-y-auto rounded-lg border bg-popover p-1 text-sm shadow-md"
                  >
                    {matches.length === 0 && (
                      <li className="px-2 py-1.5 text-muted-foreground">
                        No saved reply matches. Try another word.
                      </li>
                    )}
                    {matches.map((reply) => (
                      <li key={reply.id}>
                        <button
                          type="button"
                          className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                          onClick={() => insertCanned(reply.body)}
                        >
                          <span className="flex items-center gap-1.5 font-medium">
                            {reply.title}
                            {reply.shortcut && (
                              <span className="text-xs font-normal text-muted-foreground">
                                /{reply.shortcut}
                              </span>
                            )}
                          </span>
                          <span className="line-clamp-1 text-xs text-muted-foreground">
                            {reply.body}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground tabular-nums">
                  {mode === 'note'
                    ? 'Saved in the thread for colleagues; never sent.'
                    : humanAgent
                      ? 'Sent as a reply from a person: more than 24 hours have passed since their last message.'
                      : `${body.length} / ${maxChars}`}
                </p>
                <div className="flex items-center gap-1.5">
                  {articles && mode === 'reply' && (
                    <ArticlePicker
                      target={{ conversationId }}
                      onInsert={(text) =>
                        setBody((current) =>
                          current.trim() ? `${current.trimEnd()}\n${text}` : text,
                        )
                      }
                    />
                  )}
                  {canned.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label="Insert a saved reply"
                      aria-expanded={picker !== null}
                      onClick={() => setPicker(picker === null ? '' : null)}
                    >
                      <MessageSquareText aria-hidden />
                    </Button>
                  )}
                  {mode === 'reply' && attach && (
                    <>
                      <input
                        ref={fileInput}
                        type="file"
                        className="sr-only"
                        tabIndex={-1}
                        aria-hidden
                        accept={Object.keys(attach.limits).join(',')}
                        onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label="Attach a photo or file"
                        disabled={isPending}
                        onClick={() => fileInput.current?.click()}
                      >
                        <Paperclip aria-hidden />
                      </Button>
                    </>
                  )}
                  {mode === 'note' ? (
                    <ActionButton
                      type="submit"
                      size="sm"
                      variant="secondary"
                      reason={!note.trim() && 'Write the note first'}
                    >
                      <BookmarkPlus aria-hidden /> Save note
                    </ActionButton>
                  ) : (
                    <ActionButton
                      type="submit"
                      size="sm"
                      reason={
                        !file && body.trim().length === 0 && 'Write a message or add a file first'
                      }
                    >
                      <Send aria-hidden /> Send
                    </ActionButton>
                  )}
                </div>
              </div>
            </form>
          )}
        </div>
      )}
      {canReply && extra && (
        // On a wide screen the thread has a fixed height: a tall template form scrolls in place
        // instead of spilling over the page.
        <div className="shrink-0 lg:max-h-[45dvh] lg:overflow-y-auto">{extra}</div>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}
