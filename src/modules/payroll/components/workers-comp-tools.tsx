'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  recordWorkersCompAction,
  removeWorkersCompPolicyAction,
  saveWorkersCompPolicyAction,
  voidWorkersCompAction,
} from '../actions';
import { PAYROLL_TAX_STATES, STATE_NAMES, toCents, type PayrollTaxState } from '../payroll-tax';
import { WAGE_PARTS, WAGE_PART_KEYS, schemeFor, type WagePart } from '../workers-comp';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export type PolicyValues = {
  state: PayrollTaxState;
  insurer: string;
  policyNumber: string;
  periodStartMonth: number;
  rate: string;
  includedParts: WagePart[];
};

/** A policy in one state and what its insurer's wage definition counts (ADR-105). */
export function WorkersCompPolicyForm({
  initial,
  taken,
}: {
  initial: PolicyValues | null;
  taken: PayrollTaxState[];
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const choices = PAYROLL_TAX_STATES.filter((state) => !taken.includes(state));
  const start = choices[0] ?? 'NSW';
  const [values, setValues] = useState<PolicyValues>(
    initial ?? {
      state: start,
      insurer: '',
      policyNumber: '',
      periodStartMonth: 7,
      rate: '',
      includedParts: schemeFor(start).included,
    },
  );
  const scheme = schemeFor(values.state);
  const set = <K extends keyof PolicyValues>(key: K, value: PolicyValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  if (!initial && choices.length === 0) return null;
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(() =>
          saveWorkersCompPolicyAction({ ...values, periodStartMonth: values.periodStartMonth }),
        );
      }}
    >
      {!initial && (
        <Field name="wc-state" label="State or territory">
          <NativeSelect
            id="wc-state"
            value={values.state}
            onChange={(event) => {
              const state = event.target.value as PayrollTaxState;
              setValues((current) => ({
                ...current,
                state,
                includedParts: schemeFor(state).included,
              }));
            }}
          >
            {choices.map((state) => (
              <option key={state} value={state}>
                {STATE_NAMES[state]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <Field name={`wc-insurer-${values.state}`} label="Insurer">
        <Input
          id={`wc-insurer-${values.state}`}
          maxLength={120}
          value={values.insurer}
          placeholder={scheme.scheme}
          onChange={(event) => set('insurer', event.target.value)}
        />
      </Field>
      <Field name={`wc-policy-${values.state}`} label="Policy number">
        <Input
          id={`wc-policy-${values.state}`}
          maxLength={60}
          value={values.policyNumber}
          onChange={(event) => set('policyNumber', event.target.value)}
        />
      </Field>
      <Field name={`wc-month-${values.state}`} label="Policy year starts">
        <NativeSelect
          id={`wc-month-${values.state}`}
          value={String(values.periodStartMonth)}
          onChange={(event) => set('periodStartMonth', Number(event.target.value))}
        >
          {MONTHS.map((month, index) => (
            <option key={month} value={index + 1}>
              1 {month}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        name={`wc-rate-${values.state}`}
        label="Premium rate %"
        hint="From your premium notice, for an estimate"
      >
        <Input
          id={`wc-rate-${values.state}`}
          inputMode="decimal"
          value={values.rate}
          onChange={(event) => set('rate', event.target.value)}
        />
      </Field>
      <fieldset className="sm:col-span-3">
        <legend className="mb-1 text-sm font-medium">
          What the wage definition counts{' '}
          {!scheme.confirmed && (
            <span className="font-normal text-destructive">
              (not confirmed by Meroidea: check each against your insurer’s definition)
            </span>
          )}
        </legend>
        <div className="grid gap-1 sm:grid-cols-2">
          {WAGE_PART_KEYS.map((part) => (
            <label key={part} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={values.includedParts.includes(part)}
                onChange={(event) =>
                  set(
                    'includedParts',
                    event.target.checked
                      ? [...values.includedParts, part]
                      : values.includedParts.filter((item) => item !== part),
                  )
                }
              />
              {WAGE_PARTS[part]}
              {scheme.confirmed && scheme.unconfirmed.includes(part) && (
                <span className="text-xs text-muted-foreground">(definition silent: check)</span>
              )}
            </label>
          ))}
        </div>
      </fieldset>
      <FormActions className="sm:col-span-3">
        <Button type="submit" size="sm" variant="outline" disabled={isPending}>
          {initial ? 'Save' : 'Add policy'}
        </Button>
        {initial && (
          <Button
            className="text-destructive-text"
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => run(() => removeWorkersCompPolicyAction({ state: initial.state }))}
          >
            Remove
          </Button>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </FormActions>
    </form>
  );
}

/** Records the declaration made to the insurer for an ended policy year. */
export function RecordDeclarationForm({
  state,
  periodStart,
  payslipWages,
  today,
}: {
  state: PayrollTaxState;
  periodStart: string;
  /** Dollars and cents by the definition, from payslips. */
  payslipWages: string;
  today: string;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [other, setOther] = useState('');
  const [estimate, setEstimate] = useState(payslipWages);
  const [declaredOn, setDeclaredOn] = useState(today);
  const [reference, setReference] = useState('');
  const [checked, setChecked] = useState(false);
  const otherCents = /^-?\d{1,12}(\.\d{1,2})?$/.test(other.trim()) ? toCents(other.trim()) : 0;
  const total = toCents(payslipWages) + otherCents;
  return (
    <form
      className="grid gap-3 sm:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault();
        run(() =>
          recordWorkersCompAction({
            state,
            periodStart,
            otherWages: other,
            estimatedWages: estimate,
            expectedPayslipWages: payslipWages,
            declaredOn,
            reference,
            checked: checked as true,
          }),
        );
      }}
    >
      <Field
        name={`wc-other-${state}-${periodStart}`}
        label="Other wages"
        hint="Fringe benefits, deemed contractors, pay outside Meroidea"
      >
        <Input
          id={`wc-other-${state}-${periodStart}`}
          inputMode="decimal"
          value={other}
          onChange={(event) => setOther(event.target.value)}
        />
      </Field>
      <Field name={`wc-estimate-${state}-${periodStart}`} label="Estimate for next year">
        <Input
          id={`wc-estimate-${state}-${periodStart}`}
          inputMode="decimal"
          value={estimate}
          onChange={(event) => setEstimate(event.target.value)}
        />
      </Field>
      <Field name={`wc-declared-${state}-${periodStart}`} label="Declared on">
        <Input
          id={`wc-declared-${state}-${periodStart}`}
          type="date"
          max={today}
          value={declaredOn}
          onChange={(event) => setDeclaredOn(event.target.value)}
        />
      </Field>
      <Field name={`wc-ref-${state}-${periodStart}`} label="Reference">
        <Input
          id={`wc-ref-${state}-${periodStart}`}
          maxLength={100}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
      </Field>
      <label className="flex items-start gap-2 text-sm sm:col-span-4">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
        />
        The parts counted match my insurer’s wage definition, and actual wages of $
        {(total / 100).toLocaleString('en-AU', { minimumFractionDigits: 2 })} are what I declared.
      </label>
      <FormActions className="sm:col-span-4">
        <ActionButton
          type="submit"
          size="sm"
          disabled={isPending}
          reason={!checked && 'Tick the box to confirm first'}
        >
          Record declaration
        </ActionButton>
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </FormActions>
    </form>
  );
}

export function VoidDeclarationForm({ id }: { id: string }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [reason, setReason] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        aria-label="Why it is voided"
        placeholder="Why, for the record"
        className="h-8 w-48"
        maxLength={300}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button
        size="sm"
        variant="ghost"
        disabled={isPending}
        onClick={() => run(() => voidWorkersCompAction({ id, reason }))}
      >
        Void
      </Button>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}
