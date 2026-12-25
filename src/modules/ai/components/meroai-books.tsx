'use client';

import { AlertTriangle, ExternalLink, Paperclip, X } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, useTransition } from 'react';

import { MeroOrb } from '@/components/motion/mero-orb';
import { Badge } from '@/components/ui/badge';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { formatMoney } from '@/lib/format';
import { BillForm, type SupplierDefault } from '@/modules/books/components/bill-forms';
import type { AccountOption, TaxOption } from '@/modules/books/components/entry-forms';

import { readBillWithMeroAIAction, reviewBasWithMeroAIAction } from '../actions';
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENT_BYTES } from '../attachments';
import type { BasReview, BillReading } from '../meroai-books';

const SEVERITY = {
  high: { label: 'Check first', variant: 'destructive' },
  medium: { label: 'Worth a look', variant: 'secondary' },
  low: { label: 'Minor', variant: 'outline' },
} as const;

/**
 * MeroAI reviews a Business Activity Statement before it is lodged (ADR-095). It reads the
 * figures the books worked out and points at entries worth a second look; it changes nothing.
 */
export function MeroAIBasReview({
  periodKey,
  available,
}: {
  periodKey: string;
  available: boolean;
}) {
  const [review, setReview] = useState<BasReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = () =>
    startTransition(async () => {
      setError(null);
      const result = await reviewBasWithMeroAIAction({ periodKey });
      if (result.ok) setReview(result.data);
      else setError(result.error.message);
    });
  return (
    <div className="no-print meroai-edge meroai-surface flex flex-col gap-3 rounded-xl p-4">
      <div className="flex items-center gap-2 text-sm font-medium">
        <MeroOrb size={24} state={pending ? 'thinking' : 'idle'} />
        <span>
          Review with <span className="meroai-text">MeroAI</span>
        </span>
      </div>
      {!available ? (
        <p className="text-sm text-muted-foreground">
          MeroAI needs a Gemini API key from the platform owner. The checks above work without it.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Looks for GST claimed where there is usually none, capital items recorded as expenses,
            and large changes from earlier statements. Check each suggestion yourself.
          </p>
          <Button onClick={run} disabled={pending} className="meroai-button self-start" size="sm">
            {pending ? 'MeroAI is reviewing…' : review ? 'Review again' : 'Review this statement'}
          </Button>
        </>
      )}
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      {review && (
        <div className="flex flex-col gap-3" aria-live="polite">
          <p className="text-sm">{review.summary}</p>
          {review.findings.length > 0 && (
            <ul className="flex flex-col gap-3">
              {review.findings.map((finding, index) => (
                <li key={index} className="rounded-lg border bg-card p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={SEVERITY[finding.severity].variant}>
                      {SEVERITY[finding.severity].label}
                    </Badge>
                    <span className="font-medium">{finding.title}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{finding.detail}</p>
                  {finding.suggestion && <p className="mt-1">{finding.suggestion}</p>}
                  {finding.entries.length > 0 && (
                    <p className="mt-1 flex flex-wrap gap-x-2 text-xs">
                      {finding.entries.map((entry) => (
                        <Link
                          key={entry.id}
                          href={`/books/entries/${entry.id}`}
                          className="underline underline-offset-2"
                        >
                          #{entry.number}
                        </Link>
                      ))}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {review.questions.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">Questions for your accountant</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {review.questions.map((question, index) => (
                  <li key={index}>{question}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            MeroAI can be wrong. The statement&apos;s figures come from your books, not from MeroAI.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Enter a bill by pasting it or attaching a photo or PDF: MeroAI reads it into the bill form,
 * with accounts and GST codes from your chart. Nothing is saved until you press Save.
 */
export function MeroAIBillCapture({
  available,
  today,
  accounts,
  taxCodes,
  suppliers,
  currency,
}: {
  available: boolean;
  today: string;
  accounts: AccountOption[];
  taxCodes: TaxOption[];
  suppliers: SupplierDefault[];
  currency: string;
}) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState<BillReading | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const read = () =>
    startTransition(async () => {
      setError(null);
      const result = await readBillWithMeroAIAction({
        text,
        ...(file ? { file } : {}),
      });
      if (result.ok) {
        setReading(result.data);
        setAttempt((value) => value + 1);
      } else {
        setError(result.error.fieldErrors?.file?.[0] ?? result.error.message);
      }
    });

  return (
    <div className="flex flex-col gap-5">
      {available && (
        <div className="meroai-edge meroai-surface flex flex-col gap-3 rounded-xl p-4">
          <div className="flex items-center gap-2 text-sm font-medium">
            <MeroOrb size={24} state={pending ? 'thinking' : 'idle'} />
            <span>
              Read the bill with <span className="meroai-text">MeroAI</span>
            </span>
          </div>
          <label htmlFor="meroai-bill" className="text-sm text-muted-foreground">
            Paste the bill, or attach a photo or PDF of it. MeroAI fills in the form below, with
            accounts and GST codes from your chart, and checks the totals against the bill.
          </label>
          <Textarea
            id="meroai-bill"
            rows={3}
            value={text}
            maxLength={12_000}
            onChange={(event) => setText(event.target.value)}
            placeholder="Paste the supplier’s invoice text here"
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={input}
              type="file"
              accept={ATTACHMENT_ACCEPT}
              className="sr-only"
              aria-label="Attach the bill"
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null;
                if (chosen && chosen.size > MAX_ATTACHMENT_BYTES) {
                  setError('Attach a file of 4 MB or less.');
                  return;
                }
                setFile(chosen);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => input.current?.click()}
            >
              <Paperclip aria-hidden /> {file ? 'Change file' : 'Attach photo or PDF'}
            </Button>
            {file && (
              <span className="flex items-center gap-1 text-sm text-muted-foreground">
                {file.name}
                <button
                  type="button"
                  aria-label="Remove the file"
                  onClick={() => {
                    setFile(null);
                    if (input.current) input.current.value = '';
                  }}
                >
                  <X aria-hidden className="size-4" />
                </button>
              </span>
            )}
            <ActionButton
              type="button"
              size="sm"
              className="meroai-button"
              disabled={pending}
              reason={!file && text.trim().length < 10 && 'Add a file, or describe what happened'}
              onClick={read}
            >
              {pending ? 'MeroAI is reading…' : 'Read the bill'}
            </ActionButton>
          </div>
          {error && (
            <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          )}
          {reading && (
            <div className="flex flex-col gap-2 text-sm" aria-live="polite">
              <p>
                Read {reading.draft.items.length} line
                {reading.draft.items.length === 1 ? '' : 's'}:{' '}
                {formatMoney(reading.total, currency)} including{' '}
                {formatMoney(reading.gst, currency)} GST.
                {reading.supplierKnown && ' You have billed this supplier before.'} Check the form,
                then save.
              </p>
              {reading.warnings.map((warning) => (
                <p key={warning} className="flex gap-2 text-destructive-text">
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" /> {warning}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
      <BillForm
        key={attempt}
        today={today}
        accounts={accounts}
        taxCodes={taxCodes}
        suppliers={suppliers}
        currency={currency}
        {...(reading ? { initial: reading.draft } : {})}
      />
      {!available && (
        <p className="text-xs text-muted-foreground">
          <ExternalLink aria-hidden className="mr-1 inline size-3" />
          Reading bills with MeroAI needs a Gemini API key from the platform owner.
        </p>
      )}
    </div>
  );
}
