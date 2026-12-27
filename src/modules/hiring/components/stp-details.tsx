'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { EMPLOYMENT_BASIS, INCOME_TYPES } from '@/modules/payroll/stp';

import { updateEmployeeStpAction } from '../staff-actions';
import type { EmployeeStpValues } from '../staff-schemas';

const STATES = ['NSW', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT', 'ACT', 'OTH'] as const;

/** What Single Touch Payroll reports about a person beyond their contract (ADR-097). */
export function StpDetailsForm({
  defaults,
  derivedBasis,
  declaredTaxTreatment,
  canSeeTax,
}: {
  defaults: EmployeeStpValues;
  derivedBasis: string | null;
  /** From their TFN declaration; null when it doesn't settle how they are taxed. */
  declaredTaxTreatment: string | null;
  canSeeTax: boolean;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [values, setValues] = useState<EmployeeStpValues>(defaults);
  const [saved, setSaved] = useState(false);
  const set = (key: keyof EmployeeStpValues) => (value: string) => {
    setSaved(false);
    setValues((current) => ({ ...current, [key]: value }));
  };
  const text = (
    key: keyof EmployeeStpValues,
    label: string,
    props: { maxLength?: number } = {},
  ) => (
    <Field name={`stp-${key}`} label={label}>
      <Input
        id={`stp-${key}`}
        value={(values[key] as string | null | undefined) ?? ''}
        onChange={(event) => set(key)(event.target.value)}
        {...props}
      />
    </Field>
  );
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => updateEmployeeStpAction(values),
          () => setSaved(true),
        );
      }}
    >
      {text('addressLine1', 'Address', { maxLength: 200 })}
      {text('addressLine2', 'Address line 2 (optional)', { maxLength: 200 })}
      {text('addressSuburb', 'Suburb or town', { maxLength: 100 })}
      <div className="grid grid-cols-3 gap-3">
        <Field name="stp-addressState" label="State">
          <NativeSelect
            id="stp-addressState"
            value={values.addressState ?? ''}
            onChange={(event) => set('addressState')(event.target.value)}
          >
            <option value="">—</option>
            {STATES.map((state) => (
              <option key={state} value={state}>
                {state === 'OTH' ? 'Overseas' : state}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {text('addressPostcode', 'Postcode', { maxLength: 10 })}
        {text('addressCountry', 'Country', { maxLength: 2 })}
      </div>
      <Field
        name="stp-employmentBasis"
        label="Employment basis"
        hint={
          derivedBasis ? `From the contract: ${EMPLOYMENT_BASIS[derivedBasis as 'F']}` : undefined
        }
      >
        <NativeSelect
          id="stp-employmentBasis"
          value={values.employmentBasis ?? ''}
          onChange={(event) => set('employmentBasis')(event.target.value)}
        >
          <option value="">As the contract says</option>
          {Object.entries(EMPLOYMENT_BASIS).map(([code, label]) => (
            <option key={code} value={code}>
              {code} – {label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field name="stp-incomeType" label="Income type">
        <NativeSelect
          id="stp-incomeType"
          value={values.incomeType ?? 'SAW'}
          onChange={(event) => set('incomeType')(event.target.value)}
        >
          {Object.entries(INCOME_TYPES).map(([code, label]) => (
            <option key={code} value={code}>
              {code} – {label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {['WHM', 'FEI', 'IAA'].includes(values.incomeType ?? '') &&
        text('incomeCountry', 'Country for this income (two letters)', { maxLength: 2 })}
      {canSeeTax && (!declaredTaxTreatment || defaults.taxTreatmentCode) && (
        <Field
          name="stp-taxTreatmentCode"
          label="Special tax category (optional)"
          hint={
            declaredTaxTreatment
              ? 'Leave blank to follow their TFN declaration.'
              : 'Only for someone who isn’t a regular Australian resident for tax. This is the ATO’s six-character code, not their TFN.'
          }
        >
          <Input
            id="stp-taxTreatmentCode"
            maxLength={6}
            value={values.taxTreatmentCode ?? ''}
            onChange={(event) => set('taxTreatmentCode')(event.target.value.toUpperCase())}
          />
        </Field>
      )}
      <div className="flex flex-col gap-2 sm:col-span-2">
        <ErrorNote error={error} onDismiss={() => setError(null)} />
        {saved && !error && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
            Saved.
          </Notice>
        )}
        <FormActions>
          <Button type="submit" variant="outline" disabled={isPending}>
            Save STP details
          </Button>
        </FormActions>
      </div>
    </form>
  );
}
