'use client';

import { Check, FilePlus2, Loader2, Send, PenLine, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';

import { MeroOrb } from '@/components/motion/mero-orb';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { DocumentExtension } from '@/modules/files/formats';

import { askDocumentWithMeroAIAction } from '../actions';
import { markdownToBlocks } from '../markdown-blocks';
import type { MeroAIDocumentInput } from '../schemas';
import type { DocumentWrite } from '../types';

/*
 * MeroAI in documents (ADR-112): a side panel in the editor. MeroAI answers about the open
 * document and, when asked, writes into it where the cursor is. What it writes is in the
 * document like any typing: Undo (Ctrl+Z) takes it out, and saving works as always, keeping
 * every earlier version in the history.
 */

export type DocumentContent = NonNullable<MeroAIDocumentInput['content']>;

type Message =
  | { id: number; role: 'person'; text: string }
  | {
      id: number;
      role: 'meroai';
      text: string;
      write: DocumentWrite | null;
      /** What the writing is, counted by the server, e.g. "replaces the whole document · 2,140 words". */
      written: string | null;
      status: 'none' | 'adding' | 'added' | 'failed';
      error?: string;
    };

const SUGGESTIONS: Record<DocumentExtension, { blank: string[]; filled: string[] }> = {
  docx: {
    blank: [
      'Write a letter to all staff thanking them for their hard work',
      'Write a job advertisement for a part-time role',
      'Draft a simple leave policy for our staff',
    ],
    filled: [
      'Summarise this document',
      'What are the key points?',
      'List the dates and deadlines in it',
      'Check it for spelling and grammar mistakes',
    ],
  },
  xlsx: {
    blank: [
      'Make a weekly staff hours sheet with totals',
      'Make a simple monthly budget with totals',
      'Make a stock list with item, quantity and price',
    ],
    filled: ['Summarise this spreadsheet', 'What stands out in these numbers?', 'Add a totals row'],
  },
  pptx: {
    blank: [
      'Make five slides introducing our business',
      'Make slides for a team meeting about this month’s goals',
    ],
    filled: [
      'Summarise this presentation',
      'Add a closing slide with next steps',
      'Write speaker notes for each slide',
    ],
  },
  pdf: {
    blank: ['What is this document about?'],
    filled: [
      'Summarise this document',
      'What are the key points?',
      'List the dates, amounts and deadlines',
      'Is there anything unusual I should check?',
    ],
  },
};

/** **Bold** words as bold, everything else as plain text: never markup from the model. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g);
  return (
    <>
      {parts.map((part, index) =>
        /^\*\*[^*\n]+\*\*$/.test(part) ? (
          <strong key={index}>{part.slice(2, -2)}</strong>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/**
 * A reply in MeroAI's plain Markdown, shown as headings, paragraphs, lists and tables built as
 * React elements from plain words: never the model's markup.
 */
export function ReplyText({ text }: { text: string }) {
  const blocks = markdownToBlocks(text);
  return (
    <div className="flex flex-col gap-2 leading-relaxed">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'heading1':
          case 'heading2':
            return (
              <h3 key={index} className="pt-1 text-sm font-semibold">
                {block.text}
              </h3>
            );
          case 'heading3':
            return (
              <h4 key={index} className="text-sm font-medium">
                {block.text}
              </h4>
            );
          case 'paragraph':
            return (
              <p key={index} className="whitespace-pre-line">
                <Inline text={block.text} />
              </p>
            );
          case 'bullets':
          case 'numbered': {
            const List = block.kind === 'bullets' ? 'ul' : 'ol';
            return (
              <List
                key={index}
                className={cn(
                  'flex flex-col gap-1 pl-5',
                  block.kind === 'bullets' ? 'list-disc' : 'list-decimal',
                )}
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex}>
                    <Inline text={item} />
                  </li>
                ))}
              </List>
            );
          }
          case 'table': {
            const [head, ...rows] = block.rows;
            return (
              <div key={index} className="relative overflow-x-auto rounded-md border">
                <table className="w-full text-xs">
                  {head && (
                    <thead className="bg-muted">
                      <tr>
                        {head.map((cell, cellIndex) => (
                          <th key={cellIndex} className="px-2 py-1 text-left font-medium">
                            <Inline text={cell} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {rows.map((row, rowIndex) => (
                      <tr key={rowIndex} className="border-t">
                        {row.map((cell, cellIndex) => (
                          <td key={cellIndex} className="px-2 py-1 align-top">
                            <Inline text={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
        }
      })}
    </div>
  );
}

/** While MeroAI works: long writing takes a while, so say so rather than look stuck. */
function Working() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <span>
      {slow
        ? 'MeroAI is still working: long writing can take a minute or two…'
        : 'MeroAI is reading the document…'}
    </span>
  );
}

export function MeroAIDocumentPanel({
  documentId,
  extension,
  canWrite,
  read,
  insert,
  onClose,
}: {
  documentId: string;
  extension: DocumentExtension;
  canWrite: boolean;
  /** What the editor shows now; null for a PDF, which the server reads itself. */
  read: () => Promise<DocumentContent | null>;
  /** Puts MeroAI's writing into the open document. */
  insert: (write: DocumentWrite) => Promise<void>;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blank, setBlank] = useState<boolean | null>(extension === 'pdf' ? false : null);
  const counter = useRef(0);
  const list = useRef<HTMLOListElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // Whether the document is empty decides what MeroAI suggests first.
  useEffect(() => {
    if (extension === 'pdf') return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Just after the document appears the editor may not answer yet: try again a few times
    // rather than treat a blank page as a filled one.
    const attempt = (left: number) => {
      read()
        .then((content) => live && setBlank(content?.blank ?? false))
        .catch(() => {
          if (!live) return;
          if (left > 0) timer = setTimeout(() => attempt(left - 1), 1500);
          else setBlank(false);
        });
    };
    attempt(4);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [extension, read]);

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }, [messages]);

  const update = (id: number, change: Partial<Extract<Message, { role: 'meroai' }>>) =>
    setMessages((all) =>
      all.map((message) =>
        message.id === id && message.role === 'meroai' ? { ...message, ...change } : message,
      ),
    );

  const add = useCallback(
    async (id: number, write: DocumentWrite) => {
      update(id, { status: 'adding', error: undefined });
      try {
        await insert(write);
        update(id, { status: 'added' });
      } catch (caught) {
        update(id, {
          status: 'failed',
          error: caught instanceof Error ? caught.message : 'It could not be added.',
        });
      }
    },
    [insert],
  );

  const send = async (text: string) => {
    const message = text.trim();
    if (message.length < 2 || busy) return;
    setBusy(true);
    setError(null);
    counter.current += 1;
    const personId = counter.current;
    // What MeroAI put into the document is part of the conversation: "make it longer" refers to it.
    const history = messages.slice(-8).map((item) => ({
      role: item.role,
      text: (item.role === 'meroai' && item.written && item.status === 'added'
        ? `${item.text}\n[Put into the document: ${item.written}]`
        : item.text
      ).slice(0, 4000),
    }));
    setMessages((all) => [...all, { id: personId, role: 'person', text: message }]);
    setDraft('');
    try {
      const content = await read();
      if (content) setBlank(content.blank);
      const result = await askDocumentWithMeroAIAction({
        documentId,
        message,
        history,
        content,
      });
      if (!result.ok) {
        setError(Object.values(result.error.fieldErrors ?? {})[0]?.[0] ?? result.error.message);
        setMessages((all) => all.filter((item) => item.id !== personId));
        setDraft(message);
        return;
      }
      counter.current += 1;
      const replyId = counter.current;
      setMessages((all) => [
        ...all,
        {
          id: replyId,
          role: 'meroai',
          text: result.data.reply,
          write: result.data.write,
          written: result.data.written,
          status: result.data.write ? 'adding' : 'none',
        },
      ]);
      if (result.data.write) await add(replyId, result.data.write);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'MeroAI could not answer.');
      setMessages((all) => all.filter((item) => item.id !== personId));
      setDraft(message);
    } finally {
      setBusy(false);
    }
  };

  const suggestions =
    blank === null ? [] : SUGGESTIONS[extension][blank && canWrite ? 'blank' : 'filled'];

  return (
    <aside
      aria-label="MeroAI"
      className="meroai-surface flex h-full w-[360px] shrink-0 flex-col border-l bg-card lg:w-[400px]"
    >
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <MeroOrb size={22} state={busy ? 'thinking' : 'idle'} />
        <h2 className="text-sm font-semibold">
          Ask <span className="meroai-text">MeroAI</span>
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="ml-auto size-7"
          aria-label="Close MeroAI"
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-sm">
        {messages.length === 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-muted-foreground">
              {extension === 'pdf' || !canWrite
                ? 'Ask anything about this document: MeroAI reads it and answers from it.'
                : blank
                  ? 'Tell MeroAI what to write, and it goes straight onto the page. It uses your business details, and your name and role, where they belong.'
                  : 'Ask about this document, or tell MeroAI what to write: a new section, a rewrite of the whole document, or a change to the text you select.'}
            </p>
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((text) => (
                  <button
                    key={text}
                    type="button"
                    disabled={busy}
                    onClick={() => void send(text)}
                    className="rounded-md border bg-background px-2.5 py-1 text-left text-xs hover:bg-muted"
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {messages.length > 0 && (
          <ol ref={list} className="flex flex-col gap-2.5" aria-live="polite">
            {messages.map((message) =>
              message.role === 'person' ? (
                <li
                  key={message.id}
                  className="max-w-[85%] self-end rounded-lg bg-accent px-2.5 py-1.5 whitespace-pre-line"
                >
                  {message.text}
                </li>
              ) : (
                <li
                  key={message.id}
                  className="flex flex-col gap-2 rounded-lg border bg-background px-2.5 py-2"
                  data-sensitive
                >
                  <ReplyText text={message.text} />
                  {message.write && (
                    <div
                      className={cn(
                        'flex flex-col gap-1.5 rounded-md border px-2 py-1.5 text-xs',
                        message.status === 'failed'
                          ? 'border-destructive/40'
                          : 'border-primary/30 bg-accent/40',
                      )}
                    >
                      {message.status === 'adding' && (
                        <span role="status" className="flex items-center gap-1.5">
                          <Loader2 aria-hidden className="size-3.5 animate-spin" /> Adding to your
                          document…
                        </span>
                      )}
                      {message.status === 'added' && (
                        <span role="status" className="flex items-center gap-1.5">
                          <Check aria-hidden className="size-3.5 shrink-0 text-primary" /> In your
                          document: {message.written}. Press Ctrl+Z in the document to undo it.
                        </span>
                      )}
                      {message.status === 'failed' && (
                        <>
                          <Notice tone="error" role="alert">
                            {message.error}
                          </Notice>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 self-start text-xs"
                            onClick={() => message.write && void add(message.id, message.write)}
                          >
                            <FilePlus2 aria-hidden /> Add to document
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              ),
            )}
            {busy && messages.at(-1)?.role === 'person' && (
              <li role="status" className="flex items-center gap-2 text-muted-foreground">
                <PenLine aria-hidden className="size-4 shrink-0" /> <Working />
              </li>
            )}
          </ol>
        )}

        {error && (
          <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}
      </div>

      <form
        className="flex flex-col gap-1.5 border-t p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="meroai-document-message" className="sr-only">
          Message to MeroAI
        </label>
        <div className="flex items-end gap-2">
          <Textarea
            ref={input}
            id="meroai-document-message"
            value={draft}
            rows={2}
            maxLength={2000}
            disabled={busy}
            placeholder={
              canWrite && extension !== 'pdf'
                ? 'Ask a question, or say what to write…'
                : 'Ask about this document…'
            }
            className="min-h-[2.5rem] resize-none"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send(draft);
              }
            }}
          />
          <ActionButton
            type="submit"
            size="icon"
            className="meroai-button shrink-0"
            disabled={busy}
            reason={draft.trim().length < 2 && 'Type a question first'}
            aria-label="Send to MeroAI"
          >
            {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Send aria-hidden />}
          </ActionButton>
        </div>
        <p className="text-xs text-muted-foreground">
          MeroAI can make mistakes: check names, figures and dates before you share.
        </p>
      </form>
    </aside>
  );
}
