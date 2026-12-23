'use client';

import { PenLine, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { signPayChangeAction, withdrawContractAction } from '@/modules/hiring/actions';

import { SentLink } from './contract-actions';
import { HireForm, type PayChangeMode } from './hire-form';

/** Opens the form that prepares a change. Nothing is signed or sent from it. */
export function ChangePayConditions({
  currency,
  fairWorkConnected,
  change,
}: {
  currency: string;
  fairWorkConnected: boolean;
  change: Omit<PayChangeMode, 'onDone' | 'onCancel'>;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  if (!open) {
    return (
      <div>
        <Button onClick={() => setOpen(true)}>
          <PenLine aria-hidden /> Change pay conditions
        </Button>
      </div>
    );
  }
  return (
    <section
      aria-labelledby="change-pay-title"
      className="flex flex-col gap-5 rounded-xl border p-4 sm:p-5"
    >
      <div>
        <h2 id="change-pay-title" className="text-lg font-semibold">
          Change pay conditions
        </h2>
        <p className="text-sm text-muted-foreground">
          Nothing changes yet. You review and sign it next, then they sign it.
        </p>
      </div>
      <HireForm
        currency={currency}
        fairWorkConnected={fairWorkConnected}
        change={{ ...change, onDone: close, onCancel: close }}
      />
    </section>
  );
}

type Sent = { emailed: true } | { emailed: false; link: string };

/**
 * Signs a prepared change for the business and sends it, or drops it. Kept on the page after
 * sending too, because the link can only be shown once.
 */
export function SignPayChange({
  contractId,
  email,
  draft,
  canSign,
}: {
  contractId: string;
  email: string;
  draft: boolean;
  canSign: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [isPending, startTransition] = useTransition();

  const sign = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      setError(null);
      const result = await signPayChangeAction({ id: contractId, fullName: name });
      if (!result.ok) {
        return setError(result.error.fieldErrors?.fullName?.[0] ?? result.error.message);
      }
      setSent(result.data);
      router.refresh();
    });
  };
  const discard = () =>
    startTransition(async () => {
      setError(null);
      const result = await withdrawContractAction({ id: contractId });
      if (!result.ok) return setError(result.error.message);
      router.refresh();
    });

  if (!draft) return sent ? <SentLink sent={sent} email={email} /> : null;
  return (
    <form onSubmit={sign} className="flex flex-col gap-3">
      {canSign ? (
        <div className="flex max-w-md flex-col gap-1.5">
          <Label htmlFor="sign-pay-change">Type your full name to sign for the business</Label>
          <Input
            id="sign-pay-change"
            value={name}
            required
            maxLength={170}
            autoComplete="off"
            aria-describedby="sign-pay-change-hint"
            onChange={(event) => setName(event.target.value)}
          />
          <p id="sign-pay-change-hint" className="text-xs text-muted-foreground">
            Recorded with the date, time and IP address as your signature. They are then emailed a
            link to sign.
          </p>
        </div>
      ) : (
        <Notice tone="info">Someone from the business has to sign this change.</Notice>
      )}
      <div className="flex flex-wrap gap-2">
        {canSign && (
          <Button type="submit" disabled={isPending || !name.trim()}>
            <PenLine aria-hidden /> Sign and send
          </Button>
        )}
        <Button type="button" variant="outline" onClick={discard} disabled={isPending}>
          <Trash2 aria-hidden /> Discard change
        </Button>
      </div>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </form>
  );
}
