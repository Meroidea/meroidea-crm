'use client';

import { Check, Copy, MailCheck, Send, Undo2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { sendContractAction, withdrawContractAction } from '@/modules/hiring/actions';
import type { ContractStatus } from '@/modules/hiring/types';

/** Send, re-send and withdraw. The link is shown once, right after sending, to copy if needed. */
export function ContractActions({
  contractId,
  status,
  email,
  change = false,
}: {
  contractId: string;
  status: ContractStatus;
  email: string;
  /** A change to pay conditions: it is signed before it is first sent, by another form. */
  change?: boolean;
}) {
  const router = useRouter();
  const [sent, setSent] = useState<{ emailed: true } | { emailed: false; link: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const send = () =>
    startTransition(async () => {
      setError(null);
      const result = await sendContractAction({ id: contractId });
      if (!result.ok) return setError(result.error.message);
      setSent(result.data);
      router.refresh();
    });

  const withdraw = () =>
    startTransition(async () => {
      setError(null);
      const result = await withdrawContractAction({ id: contractId });
      if (!result.ok) return setError(result.error.message);
      setSent(null);
      router.refresh();
    });

  if (status !== 'draft' && status !== 'sent') return null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={send} disabled={isPending}>
          <Send aria-hidden /> {status === 'draft' ? 'Send for acceptance' : 'Send a new link'}
        </Button>
        {status === 'sent' && (
          <Button variant="outline" onClick={withdraw} disabled={isPending}>
            <Undo2 aria-hidden /> {change ? 'Withdraw change' : 'Withdraw offer'}
          </Button>
        )}
      </div>

      {sent && <SentLink sent={sent} email={email} />}
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </div>
  );
}

/** What happened to the link after sending; the link itself when the business must pass it on. */
export function SentLink({
  sent,
  email,
}: {
  sent: { emailed: true } | { emailed: false; link: string };
  email: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border bg-muted/60 p-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <MailCheck aria-hidden className="size-4 text-primary" />
        {sent.emailed
          ? `Emailed to ${email}.`
          : 'Not emailed: email sending is not set up, or the message could not be sent.'}
      </p>
      {!sent.emailed && (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Copy this link and send it to them yourself. It is shown only now. Any earlier link has
            stopped working.
          </p>
          <div className="mt-2 flex gap-2">
            <Input
              readOnly
              value={sent.link}
              aria-label="One-time link"
              onFocus={(e) => e.target.select()}
            />
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(sent.link);
                setCopied(true);
              }}
            >
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
