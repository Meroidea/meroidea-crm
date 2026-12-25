'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';

import {
  markSuperReceivedAction,
  postSuperPaymentAction,
  recordSuperPaymentAction,
  voidSuperPaymentAction,
} from '../actions';

export type OpenContribution = {
  payslipId: string;
  employeeName: string;
  /** Formatted for display. */
  paidLabel: string;
  dueLabel: string;
  /** Dollars and cents still owed, e.g. "111.36". */
  outstanding: string;
};

type BankOption = { id: string; label: string };

/** Super sent to funds, covering the paydays ticked (ADR-100). */
export function RecordSuperPaymentForm({
  open,
  today,
  banks,
}: {
  open: OpenContribution[];
  today: string;
  /** Null when this person cannot record payroll in the books. */
  banks: BankOption[] | null;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const owing = open.filter((item) => item.outstanding !== '0.00');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [sentOn, setSentOn] = useState(today);
  const [receivedOn, setReceivedOn] = useState('');
  const [method, setMethod] = useState('clearing_house');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [bank, setBank] = useState(banks?.[0]?.id ?? '');
  const [saved, setSaved] = useState(false);
  const ids = Object.keys(chosen);
  const totalCents = ids.reduce((total, id) => {
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(chosen[id] ?? '');
    return match ? total + Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : total;
  }, 0);

  if (owing.length === 0) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {saved ? 'Payment recorded. ' : ''}No super is waiting to be paid.
      </p>
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        run(
          () =>
            recordSuperPaymentAction({
              sentOn,
              receivedOn: receivedOn || null,
              method: method as 'fund',
              reference,
              note,
              items: ids.map((payslipId) => ({ payslipId, amount: chosen[payslipId] ?? '' })),
              bankAccountId: banks && bank ? bank : null,
            }),
          () => {
            setSaved(true);
            setChosen({});
            setReference('');
            setNote('');
          },
        );
      }}
    >
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">Super this payment covers</legend>
        <div className="flex gap-2 text-xs">
          <button
            type="button"
            className="underline-offset-4 hover:underline"
            onClick={() =>
              setChosen(Object.fromEntries(owing.map((item) => [item.payslipId, item.outstanding])))
            }
          >
            Choose all
          </button>
          <button
            type="button"
            className="underline-offset-4 hover:underline"
            onClick={() => setChosen({})}
          >
            Clear
          </button>
        </div>
        <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-md border">
          {owing.map((item) => {
            const checked = item.payslipId in chosen;
            return (
              <li key={item.payslipId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      setChosen((current) => {
                        const next = { ...current };
                        if (event.target.checked) next[item.payslipId] = item.outstanding;
                        else delete next[item.payslipId];
                        return next;
                      })
                    }
                  />
                  <span className="truncate" data-sensitive>
                    {item.employeeName}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    paid {item.paidLabel}, due {item.dueLabel}
                  </span>
                </label>
                <Input
                  aria-label={`Amount for ${item.employeeName}, paid ${item.paidLabel}`}
                  inputMode="decimal"
                  className="h-8 w-28 text-right tabular-nums"
                  disabled={!checked}
                  value={checked ? (chosen[item.payslipId] ?? '') : item.outstanding}
                  onChange={(event) =>
                    setChosen((current) => ({ ...current, [item.payslipId]: event.target.value }))
                  }
                />
              </li>
            );
          })}
        </ul>
        <p className="text-sm tabular-nums">
          Total: ${Math.floor(totalCents / 100).toLocaleString('en-AU')}.
          {String(totalCents % 100).padStart(2, '0')} for {ids.length} payday
          {ids.length === 1 ? '' : 's'}
        </p>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="super-sent" label="Sent on" hint="The day the money left the business">
          <Input
            id="super-sent"
            type="date"
            max={today}
            value={sentOn}
            onChange={(event) => setSentOn(event.target.value)}
          />
        </Field>
        <Field
          name="super-received"
          label="Fund received it on"
          hint="Leave empty until the fund or clearing house confirms"
        >
          <Input
            id="super-received"
            type="date"
            max={today}
            value={receivedOn}
            onChange={(event) => setReceivedOn(event.target.value)}
          />
        </Field>
        <Field name="super-method" label="Paid through">
          <NativeSelect
            id="super-method"
            value={method}
            onChange={(event) => setMethod(event.target.value)}
          >
            <option value="clearing_house">A clearing house</option>
            <option value="fund">The fund directly</option>
            <option value="other">Other</option>
          </NativeSelect>
        </Field>
        <Field name="super-reference" label="Payment reference">
          <Input
            id="super-reference"
            maxLength={100}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </Field>
        <Field name="super-note" label="Note">
          <Input
            id="super-note"
            maxLength={300}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        {banks && (
          <Field
            name="super-bank"
            label="Record in the books from"
            hint="Clears super payable from this bank account"
          >
            <NativeSelect
              id="super-bank"
              value={bank}
              onChange={(event) => setBank(event.target.value)}
            >
              <option value="">Do not record in the books now</option>
              {banks.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
      </div>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {saved && !error && (
        <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
          Payment recorded.
        </Notice>
      )}
      <FormActions>
        <ActionButton
          type="submit"
          disabled={isPending}
          reason={ids.length === 0 && 'Tick at least one amount first'}
        >
          Record super payment
        </ActionButton>
      </FormActions>
    </form>
  );
}

/** Confirming receipt, voiding, or recording a payment in the books. */
export function SuperPaymentActions({
  paymentId,
  sentOn,
  today,
  canMarkReceived,
  banks,
}: {
  paymentId: string;
  sentOn: string;
  today: string;
  canMarkReceived: boolean;
  /** Set when the payment is not in the books and this person may record it there. */
  banks: BankOption[] | null;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [mode, setMode] = useState<'none' | 'received' | 'void' | 'books'>('none');
  const [receivedOn, setReceivedOn] = useState(today);
  const [reason, setReason] = useState('');
  const [bank, setBank] = useState(banks?.[0]?.id ?? '');
  const done = () => setMode('none');

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1">
        {canMarkReceived && (
          <Button size="sm" variant="outline" onClick={() => setMode('received')}>
            Fund received it
          </Button>
        )}
        {banks && banks.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setMode('books')}>
            Record in the books
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setMode('void')}>
          Void
        </Button>
      </div>
      {mode === 'received' && (
        <div className="flex flex-wrap items-end gap-2">
          <Input
            aria-label="Day the fund received it"
            type="date"
            min={sentOn}
            max={today}
            className="h-8 w-40"
            value={receivedOn}
            onChange={(event) => setReceivedOn(event.target.value)}
          />
          <Button
            size="sm"
            disabled={isPending}
            onClick={() => run(() => markSuperReceivedAction({ paymentId, receivedOn }), done)}
          >
            Save
          </Button>
        </div>
      )}
      {mode === 'books' && banks && (
        <div className="flex flex-wrap items-end gap-2">
          <NativeSelect
            aria-label="Bank account it left"
            className="h-8 w-56"
            value={bank}
            onChange={(event) => setBank(event.target.value)}
          >
            {banks.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
          <ActionButton
            size="sm"
            disabled={isPending}
            reason={!bank && 'Choose the bank account first'}
            onClick={() =>
              run(() => postSuperPaymentAction({ paymentId, bankAccountId: bank }), done)
            }
          >
            Record
          </ActionButton>
        </div>
      )}
      {mode === 'void' && (
        <div className="flex flex-wrap items-end gap-2">
          <Input
            aria-label="Why it is voided"
            placeholder="Why, for the record"
            maxLength={300}
            className="h-8 w-56"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <Button
            size="sm"
            variant="destructive"
            disabled={isPending}
            onClick={() => run(() => voidSuperPaymentAction({ paymentId, reason }), done)}
          >
            Void payment
          </Button>
        </div>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}
