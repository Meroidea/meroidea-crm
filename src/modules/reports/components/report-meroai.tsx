'use client';

import {
  BarChart3,
  GitCompareArrows,
  ListChecks,
  Loader2,
  Send,
  MessageSquareText,
} from 'lucide-react';
import { useRef, useState, useTransition } from 'react';

import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { ReplyText } from '@/modules/ai/components/meroai-documents';

import { askReportWithMeroAIAction } from '../actions';
import type { ReportAiInput, ReportAiMode } from '../schemas';

/*
 * MeroAI beside a generated report (ADR-120). The buttons and questions send only which report
 * and period is open; the server generates the report again as the person and answers from it.
 */

type Message =
  | { id: number; role: 'person'; text: string }
  | { id: number; role: 'meroai'; text: string; failed?: boolean };

const ACTIONS: {
  mode: Exclude<ReportAiMode, 'question'>;
  label: string;
  ask: string;
  icon: typeof MessageSquareText;
}[] = [
  { mode: 'summary', label: 'Summarise', ask: 'Summarise this report', icon: ListChecks },
  {
    mode: 'compare',
    label: 'Compare with previous cycle',
    ask: 'Compare it with the previous cycle',
    icon: GitCompareArrows,
  },
  {
    mode: 'analysis',
    label: 'Detailed analysis',
    ask: 'Give me a detailed analysis',
    icon: BarChart3,
  },
];

export function ReportMeroAI({
  reportKey,
  query,
  compare,
  canCompare,
}: {
  reportKey: string;
  query: ReportAiInput['query'];
  compare: boolean;
  canCompare: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [pending, startTransition] = useTransition();
  const nextId = useRef(1);
  const end = useRef<HTMLDivElement>(null);

  function ask(mode: ReportAiMode, shown: string, typed?: string) {
    if (pending) return;
    const history = messages
      .filter((message) => !(message.role === 'meroai' && message.failed))
      .slice(-8)
      .map((message) => ({ role: message.role, text: message.text.slice(0, 6000) }));
    setMessages((current) => [...current, { id: nextId.current++, role: 'person', text: shown }]);
    startTransition(async () => {
      const result = await askReportWithMeroAIAction({
        key: reportKey,
        query,
        compare,
        mode,
        ...(typed ? { question: typed } : {}),
        history,
      });
      setMessages((current) => [
        ...current,
        result.ok
          ? { id: nextId.current++, role: 'meroai', text: result.data.reply }
          : { id: nextId.current++, role: 'meroai', text: result.error.message, failed: true },
      ]);
      requestAnimationFrame(() =>
        end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
      );
    });
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    setQuestion('');
    ask('question', text, text);
  }

  return (
    <section
      aria-labelledby="report-meroai"
      className="no-print flex flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex items-center gap-2">
        <MessageSquareText className="size-4 text-primary" aria-hidden />
        <h2 id="report-meroai" className="text-base font-semibold">
          Ask MeroAI about this report
        </h2>
      </div>
      <p className="text-sm text-muted-foreground">
        MeroAI reads this report as you see it and explains it. It changes nothing, and what you ask
        is not stored.
      </p>
      <div className="flex flex-wrap gap-2">
        {ACTIONS.filter((action) => action.mode !== 'compare' || canCompare).map((action) => (
          <Button
            key={action.mode}
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => ask(action.mode, action.ask)}
          >
            <action.icon aria-hidden />
            {action.label}
          </Button>
        ))}
      </div>

      {messages.length > 0 && (
        <div
          className="flex max-h-[36rem] flex-col gap-3 overflow-y-auto rounded-lg border bg-background p-3 text-sm"
          aria-live="polite"
        >
          {messages.map((message) =>
            message.role === 'person' ? (
              <p
                key={message.id}
                className="self-end rounded-lg bg-primary px-3 py-2 text-primary-foreground"
              >
                {message.text}
              </p>
            ) : message.failed ? (
              <Notice key={message.id} tone="error" role="alert">
                {message.text}
              </Notice>
            ) : (
              <div key={message.id} className="rounded-lg bg-muted px-3 py-2">
                <ReplyText text={message.text} />
              </div>
            ),
          )}
          {pending && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              MeroAI is reading the report…
            </p>
          )}
          <div ref={end} />
        </div>
      )}

      <form onSubmit={submit} className="flex items-end gap-2">
        <Textarea
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          maxLength={2000}
          rows={2}
          placeholder="Ask a question, e.g. Which lines grew the most?"
          aria-label="Your question about this report"
          className="min-h-0 flex-1 resize-none"
        />
        <ActionButton
          type="submit"
          size="icon"
          disabled={pending}
          reason={!question.trim() && 'Type a question first'}
          aria-label="Ask MeroAI"
        >
          <Send aria-hidden />
        </ActionButton>
      </form>
    </section>
  );
}
