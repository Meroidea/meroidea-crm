'use client';

import { Check, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { decideQuoteAction } from '@/modules/portal/public-actions';

/**
 * The customer's answer to a quote (ADR-116): they type their full name to accept, or to decline
 * with an optional reason. The business sees the name and the time; nothing else is asked.
 */
export function QuoteAnswer({
  token,
  quoteId,
  total,
}: {
  token: string;
  quoteId: string;
  total: string;
}) {
  const id = useId();
  const router = useRouter();
  const trap = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'accept' | 'decline' | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!mode) {
    return (
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={() => setMode('accept')} className="sm:flex-1">
          <Check aria-hidden /> Accept quote
        </Button>
        <Button variant="outline" onClick={() => setMode('decline')} className="sm:flex-1">
          <X aria-hidden /> Decline
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const result = await decideQuoteAction({
          token,
          quoteId,
          decision: mode,
          name,
          note: mode === 'decline' ? note : null,
          website: trap.current?.value ?? '',
        });
        setBusy(false);
        if (!result.ok) {
          setError(result.error.fieldErrors?.name?.[0] ?? result.error.message);
          return;
        }
        router.refresh();
      }}
    >
      <input
        ref={trap}
        type="text"
        name="website"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="absolute -left-[9999px] size-px opacity-0"
      />
      <p className="text-sm">
        {mode === 'accept'
          ? `By typing your name you accept this quote for ${total}.`
          : 'Let the business know you are not going ahead with this quote.'}
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-name`}>Your full name</Label>
        <Input
          id={`${id}-name`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="name"
          maxLength={120}
          required
        />
      </div>
      {mode === 'decline' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-note`}>Reason (optional)</Label>
          <Textarea
            id={`${id}-note`}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={500}
            rows={3}
          />
        </div>
      )}
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <FormActions>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setMode(null)}>
          Back
        </Button>
        <ActionButton
          type="submit"
          variant={mode === 'accept' ? 'default' : 'destructive'}
          disabled={busy}
          reason={name.trim().length < 2 && 'Type your name first'}
        >
          {busy ? 'Sending…' : mode === 'accept' ? 'Accept quote' : 'Decline quote'}
        </ActionButton>
      </FormActions>
    </form>
  );
}
