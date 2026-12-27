'use client';

import { FormActions } from '@/components/forms/form-actions';
import { PenLine, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type FormEvent } from 'react';

import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import {
  saveContractDetailsAction,
  signPayChangeAction,
  withdrawContractAction,
} from '@/modules/hiring/actions';
import type { ContractDetails, ContractShape } from '@/modules/hiring/contract-fields';
import type { PayChangeData } from '@/modules/hiring/contract-view';
import { changeWording } from '@/modules/hiring/pay-changes';
import type { Letterhead } from '@/modules/hiring/types';

import { SentLink } from './contract-actions';
import { ContractDetailsForm, detailProblems, focusFirst } from './contract-details-form';
import { ContractDocument } from './contract-document';
import type { Sent } from './contract-editor';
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

/**
 * Signs a prepared change for the business and sends it, or drops it. Kept on the page after
 * sending too, because the link can only be shown once.
 */
export function SignPayChange({
  contractId,
  email,
  draft,
  canSign,
  change,
}: {
  contractId: string;
  email: string;
  draft: boolean;
  canSign: boolean;
  /** What a draft is worded from; null once it has been sent. */
  change: { data: PayChangeData; details: ContractDetails; letterhead: Letterhead } | null;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [isPending, startTransition] = useTransition();
  const [checked, setChecked] = useState(false);
  const [details, setDetails] = useState<ContractDetails>(
    change?.details ?? { fields: {}, clauses: [], extra: [] },
  );
  const shape: ContractShape | null = change && {
    employmentType: change.data.after.employmentType,
    payBasis: change.data.after.payBasis,
    awardCode: change.data.after.awardCode,
    change: true,
  };
  const found = shape ? detailProblems(shape, details) : {};

  const sign = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(found).length > 0) {
      setError('Fill in the details marked above before signing.');
      focusFirst(found);
      return;
    }
    startTransition(async () => {
      setError(null);
      const saved = await saveContractDetailsAction({ id: contractId, details });
      if (!saved.ok) return setError(saved.error.message);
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
    <form onSubmit={sign} noValidate className="flex flex-col gap-5">
      {change && shape && (
        <>
          <ContractDetailsForm
            shape={shape}
            details={details}
            problems={checked ? found : {}}
            onChange={setDetails}
          />
          <details>
            <summary className="cursor-pointer text-sm font-medium underline-offset-4 hover:underline">
              Read the exact wording
            </summary>
            <div className="mt-3">
              <ContractDocument
                letterhead={change.letterhead}
                body={changeWording({ ...change.data, details })}
                signatures={[
                  { party: `For ${change.letterhead.name}`, name: null, did: 'Signed', when: null },
                  { party: change.data.employeeName, name: null, did: 'Signed', when: null },
                ]}
              />
            </div>
          </details>
        </>
      )}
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
      <FormActions>
        {canSign && (
          <ActionButton
            type="submit"
            disabled={isPending}
            reason={!name.trim() && 'Type your full name to sign'}
          >
            <PenLine aria-hidden /> Sign and send
          </ActionButton>
        )}
        <Button
          type="button"
          variant="outline"
          className="text-destructive-text"
          onClick={discard}
          disabled={isPending}
        >
          <Trash2 aria-hidden /> Discard change
        </Button>
      </FormActions>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </form>
  );
}
