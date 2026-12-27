'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  recordPayrollTaxReturnAction,
  removePayrollTaxRegistrationAction,
  savePayrollTaxRegistrationAction,
  savePayrollTaxSettingsAction,
  setPayrollTaxPersonAction,
  voidPayrollTaxReturnAction,
} from '../actions';
import {
  PAYROLL_TAX_STATES,
  STATE_NAMES,
  payrollTax,
  rulesFor,
  toCents,
  type EnteredRules,
  type PayrollTaxState,
} from '../payroll-tax';

const amount = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${Math.floor(Math.abs(cents) / 100).toLocaleString('en-AU')}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;

/** The state staff work in unless a person is set otherwise (ADR-102). */
export function DefaultStateForm({ defaultState }: { defaultState: PayrollTaxState | null }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [state, setState] = useState<string>(defaultState ?? '');
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field name="tax-default-state" label="Staff work in" hint="Unless a person is set below">
        <NativeSelect
          id="tax-default-state"
          value={state}
          onChange={(event) => setState(event.target.value)}
        >
          <option value="">Not set</option>
          {PAYROLL_TAX_STATES.map((code) => (
            <option key={code} value={code}>
              {STATE_NAMES[code]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Button
        variant="outline"
        disabled={isPending}
        onClick={() =>
          run(() => savePayrollTaxSettingsAction({ defaultState: state as PayrollTaxState }))
        }
      >
        Save
      </Button>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}

export type RegistrationValues = {
  state: PayrollTaxState;
  monthlyReturns: boolean;
  concession: boolean;
  groupDeduction: string;
  enteredThreshold: string;
  enteredRate: string;
};

/** Registering in a state, or changing how the business lodges there. */
export function RegistrationForm({
  initial,
  yearStart,
  taken,
}: {
  initial: RegistrationValues | null;
  yearStart: string;
  /** States already registered: not offered when adding. */
  taken: PayrollTaxState[];
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const choices = PAYROLL_TAX_STATES.filter((code) => !taken.includes(code));
  const [values, setValues] = useState<RegistrationValues>(
    initial ?? {
      state: choices[0] ?? 'NSW',
      monthlyReturns: true,
      concession: false,
      groupDeduction: '',
      enteredThreshold: '',
      enteredRate: '',
    },
  );
  const rules = rulesFor(values.state, yearStart);
  const set = <K extends keyof RegistrationValues>(key: K, value: RegistrationValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  if (!initial && choices.length === 0) return null;
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => savePayrollTaxRegistrationAction(values));
      }}
    >
      {!initial && (
        <Field name="tax-reg-state" label="State or territory">
          <NativeSelect
            id="tax-reg-state"
            value={values.state}
            onChange={(event) => set('state', event.target.value as PayrollTaxState)}
          >
            {choices.map((code) => (
              <option key={code} value={code}>
                {STATE_NAMES[code]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.monthlyReturns}
          onChange={(event) => set('monthlyReturns', event.target.checked)}
        />
        Monthly returns, then the annual reconciliation
      </label>
      {rules?.confirmed && rules.concession && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={values.concession}
            onChange={(event) => set('concession', event.target.checked)}
          />
          {rules.concession.label}
        </label>
      )}
      <Field
        name={`tax-group-${values.state}`}
        label="Group’s deduction share (a year)"
        hint="Only for a member of a group: the share the group nominated"
      >
        <Input
          id={`tax-group-${values.state}`}
          inputMode="decimal"
          value={values.groupDeduction}
          onChange={(event) => set('groupDeduction', event.target.value)}
        />
      </Field>
      {rules && !rules.confirmed && (
        <>
          <Field
            name={`tax-threshold-${values.state}`}
            label="Annual threshold"
            hint="From the revenue office, for this financial year"
          >
            <Input
              id={`tax-threshold-${values.state}`}
              inputMode="decimal"
              value={values.enteredThreshold}
              onChange={(event) => set('enteredThreshold', event.target.value)}
            />
          </Field>
          <Field name={`tax-rate-${values.state}`} label="Rate %">
            <Input
              id={`tax-rate-${values.state}`}
              inputMode="decimal"
              value={values.enteredRate}
              onChange={(event) => set('enteredRate', event.target.value)}
            />
          </Field>
        </>
      )}
      <FormActions className="sm:col-span-3">
        <Button type="submit" variant="outline" disabled={isPending}>
          {initial ? 'Save' : 'Register'}
        </Button>
        {initial && (
          <Button
            className="text-destructive-text"
            type="button"
            variant="ghost"
            disabled={isPending}
            onClick={() => run(() => removePayrollTaxRegistrationAction({ state: initial.state }))}
          >
            Remove
          </Button>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </FormActions>
    </form>
  );
}

/** Where one person works, for payroll tax. */
export function PersonStateSelect({
  employeeId,
  name,
  state,
}: {
  employeeId: string;
  name: string;
  state: PayrollTaxState | null;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  return (
    <div className="flex flex-col gap-1">
      <NativeSelect
        aria-label={`State ${name} works in`}
        className="h-8 w-44"
        disabled={isPending}
        defaultValue={state ?? ''}
        onChange={(event) =>
          run(() =>
            setPayrollTaxPersonAction({ employeeId, state: event.target.value as PayrollTaxState }),
          )
        }
      >
        <option value="">Business default</option>
        {PAYROLL_TAX_STATES.map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </NativeSelect>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}

export type ReturnInputs = {
  state: PayrollTaxState;
  kind: 'monthly' | 'annual';
  yearStart: string;
  periodStart: string;
  periodLabel: string;
  stateCents: number;
  australianCents: number;
  australianAnnualCents: number;
  /** For a month: its days and the year's. */
  days: number | null;
  daysInYear: number;
  entered: EnteredRules | null;
  concession: boolean;
  groupDeductionCents: number | null;
  today: string;
};

/** Records a return as lodged, with any wages not on Meroidea payslips added. */
export function RecordReturnForm({ inputs }: { inputs: ReturnInputs }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [other, setOther] = useState('');
  const [lodgedOn, setLodgedOn] = useState(inputs.today);
  const [reference, setReference] = useState('');
  const otherCents = /^-?\d{1,12}(\.\d{1,2})?$/.test(other.trim()) ? toCents(other.trim()) : 0;
  const rules = rulesFor(inputs.state, inputs.yearStart);
  const group =
    inputs.groupDeductionCents === null
      ? null
      : inputs.days === null
        ? inputs.groupDeductionCents
        : Math.round((inputs.groupDeductionCents * inputs.days) / inputs.daysInYear);
  const result = rules
    ? payrollTax({
        rules,
        entered: inputs.entered,
        concession: inputs.concession,
        groupDeductionCents: group,
        stateCents: inputs.stateCents + otherCents,
        australianCents: inputs.australianCents + otherCents,
        australianAnnualCents: inputs.australianAnnualCents + otherCents,
        period:
          inputs.days === null
            ? { kind: 'year' }
            : { kind: 'month', days: inputs.days, daysInYear: inputs.daysInYear },
      })
    : null;
  const tax = result?.status === 'computed' ? result.taxCents : null;
  return (
    <form
      className="grid gap-3 sm:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (tax === null) return;
        run(() =>
          recordPayrollTaxReturnAction({
            state: inputs.state,
            kind: inputs.kind,
            periodStart: inputs.periodStart,
            otherWages: other,
            expectedTax: `${Math.floor(tax / 100)}.${String(tax % 100).padStart(2, '0')}`,
            lodgedOn,
            reference,
            note: '',
          }),
        );
      }}
    >
      <Field
        name={`other-${inputs.state}-${inputs.periodStart}`}
        label="Other taxable wages"
        hint="Fringe benefits, contractors, wages paid outside Meroidea"
      >
        <Input
          id={`other-${inputs.state}-${inputs.periodStart}`}
          inputMode="decimal"
          value={other}
          onChange={(event) => setOther(event.target.value)}
        />
      </Field>
      <Field name={`lodged-${inputs.state}-${inputs.periodStart}`} label="Lodged on">
        <Input
          id={`lodged-${inputs.state}-${inputs.periodStart}`}
          type="date"
          max={inputs.today}
          value={lodgedOn}
          onChange={(event) => setLodgedOn(event.target.value)}
        />
      </Field>
      <Field name={`ref-${inputs.state}-${inputs.periodStart}`} label="Receipt or reference">
        <Input
          id={`ref-${inputs.state}-${inputs.periodStart}`}
          maxLength={100}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
      </Field>
      <div className="flex flex-col justify-end gap-1 text-sm">
        <span className="text-muted-foreground">Tax for {inputs.periodLabel}</span>
        <span className="text-lg font-semibold tabular-nums">
          {tax === null ? '—' : result?.status === 'computed' ? amount(result.taxCents) : '—'}
        </span>
      </div>
      <FormActions className="sm:col-span-4">
        <Button type="submit" size="sm" disabled={isPending || tax === null}>
          Record as lodged
        </Button>
        {result?.status === 'not_computed' && (
          <span className="text-sm text-destructive">{result.reason}</span>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </FormActions>
    </form>
  );
}

export function VoidReturnForm({ id }: { id: string }) {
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
        onClick={() => run(() => voidPayrollTaxReturnAction({ id, reason }))}
      >
        Void
      </Button>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}
