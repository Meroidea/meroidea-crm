'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { CsvDownload } from '@/components/data/csv-download';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';

import { deleteFbtBenefitAction, recordFbtExportAction, saveFbtBenefitAction } from '../actions';
import { FBT_CATEGORIES, type FbtCategory } from '../fbt';

export type FbtFormValues = {
  id: string | null;
  recipient: string;
  category: FbtCategory;
  description: string;
  gstCreditable: boolean;
  employeeContribution: string;
  baseValue: string;
  daysAvailable: string;
  heldFourYears: boolean;
  operatingCosts: string;
  businessUsePercent: string;
  loanBalance: string;
  loanRate: string;
  loanDays: string;
  value: string;
};

const EMPTY_FBT: Omit<FbtFormValues, 'daysAvailable' | 'loanDays'> = {
  id: null,
  recipient: '',
  category: 'car_statutory',
  description: '',
  gstCreditable: true,
  employeeContribution: '',
  baseValue: '',
  heldFourYears: false,
  operatingCosts: '',
  businessUsePercent: '',
  loanBalance: '',
  loanRate: '',
  value: '',
};

/** A benefit and the figures its taxable value comes from (ADR-104). */
export function FbtBenefitForm({
  initial: given,
  fbtYear,
  people,
  daysInYear,
}: {
  /** Null for a new benefit. */
  initial: FbtFormValues | null;
  fbtYear: number;
  people: string[];
  daysInYear: number;
}) {
  const initial: FbtFormValues = given ?? {
    ...EMPTY_FBT,
    daysAvailable: String(daysInYear),
    loanDays: String(daysInYear),
  };
  const { run, error, isPending, setError } = useActionRunner();
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  const set = <K extends keyof FbtFormValues>(key: K, value: FbtFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const id = values.id ?? 'new';
  const c = values.category;
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(null);
        run(
          () =>
            saveFbtBenefitAction({
              id: values.id,
              fbtYear,
              recipient: values.recipient,
              category: values.category,
              description: values.description,
              gstCreditable: values.gstCreditable,
              employeeContribution: values.employeeContribution,
              ...(c === 'car_statutory'
                ? {
                    baseValue: values.baseValue,
                    daysAvailable: values.daysAvailable as unknown as number,
                    heldFourYears: values.heldFourYears,
                  }
                : c === 'car_operating'
                  ? {
                      operatingCosts: values.operatingCosts,
                      businessUsePercent: values.businessUsePercent as unknown as number,
                    }
                  : c === 'loan'
                    ? {
                        loanBalance: values.loanBalance,
                        loanRate: values.loanRate,
                        loanDays: values.loanDays as unknown as number,
                      }
                    : { value: values.value }),
            }),
          (data) => {
            setSaved(data.taxableValue);
            if (!values.id) setValues(initial);
          },
        );
      }}
    >
      <Field name={`fbt-recipient-${id}`} label="Provided to">
        <Input
          id={`fbt-recipient-${id}`}
          list={`fbt-people-${id}`}
          maxLength={160}
          value={values.recipient}
          onChange={(event) => set('recipient', event.target.value)}
        />
        <datalist id={`fbt-people-${id}`}>
          {people.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </Field>
      <Field name={`fbt-category-${id}`} label="Benefit">
        <NativeSelect
          id={`fbt-category-${id}`}
          value={values.category}
          onChange={(event) => set('category', event.target.value as FbtCategory)}
        >
          {(Object.keys(FBT_CATEGORIES) as FbtCategory[]).map((key) => (
            <option key={key} value={key}>
              {FBT_CATEGORIES[key].label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field name={`fbt-description-${id}`} label="What it is">
        <Input
          id={`fbt-description-${id}`}
          maxLength={300}
          value={values.description}
          onChange={(event) => set('description', event.target.value)}
        />
      </Field>
      {c === 'car_statutory' && (
        <>
          <Field
            name={`fbt-base-${id}`}
            label="Base value"
            hint="Cost including GST and dealer delivery, not registration or stamp duty"
          >
            <Input
              id={`fbt-base-${id}`}
              inputMode="decimal"
              value={values.baseValue}
              onChange={(event) => set('baseValue', event.target.value)}
            />
          </Field>
          <Field name={`fbt-days-${id}`} label="Days available for private use">
            <Input
              id={`fbt-days-${id}`}
              inputMode="numeric"
              value={values.daysAvailable}
              onChange={(event) => set('daysAvailable', event.target.value)}
            />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              checked={values.heldFourYears}
              onChange={(event) => set('heldFourYears', event.target.checked)}
            />
            Held four full FBT years at 1 April (a third off)
          </label>
        </>
      )}
      {c === 'car_operating' && (
        <>
          <Field
            name={`fbt-costs-${id}`}
            label="Operating costs for the year"
            hint="Fuel, repairs, insurance, registration, and deemed depreciation and interest"
          >
            <Input
              id={`fbt-costs-${id}`}
              inputMode="decimal"
              value={values.operatingCosts}
              onChange={(event) => set('operatingCosts', event.target.value)}
            />
          </Field>
          <Field name={`fbt-business-${id}`} label="Business use % (logbook)">
            <Input
              id={`fbt-business-${id}`}
              inputMode="decimal"
              value={values.businessUsePercent}
              onChange={(event) => set('businessUsePercent', event.target.value)}
            />
          </Field>
        </>
      )}
      {c === 'loan' && (
        <>
          <Field name={`fbt-balance-${id}`} label="Loan balance">
            <Input
              id={`fbt-balance-${id}`}
              inputMode="decimal"
              value={values.loanBalance}
              onChange={(event) => set('loanBalance', event.target.value)}
            />
          </Field>
          <Field name={`fbt-rate-${id}`} label="Interest rate charged %">
            <Input
              id={`fbt-rate-${id}`}
              inputMode="decimal"
              value={values.loanRate}
              onChange={(event) => set('loanRate', event.target.value)}
            />
          </Field>
          <Field name={`fbt-loan-days-${id}`} label="Days it ran in the year">
            <Input
              id={`fbt-loan-days-${id}`}
              inputMode="numeric"
              value={values.loanDays}
              onChange={(event) => set('loanDays', event.target.value)}
            />
          </Field>
        </>
      )}
      {c !== 'car_statutory' && c !== 'car_operating' && c !== 'loan' && (
        <Field
          name={`fbt-value-${id}`}
          label="Taxable value"
          hint="After any otherwise-deductible reduction"
        >
          <Input
            id={`fbt-value-${id}`}
            inputMode="decimal"
            value={values.value}
            onChange={(event) => set('value', event.target.value)}
          />
        </Field>
      )}
      <Field name={`fbt-contribution-${id}`} label="Employee contribution">
        <Input
          id={`fbt-contribution-${id}`}
          inputMode="decimal"
          value={values.employeeContribution}
          onChange={(event) => set('employeeContribution', event.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input
          type="checkbox"
          checked={values.gstCreditable}
          onChange={(event) => set('gstCreditable', event.target.checked)}
        />
        The business could claim GST credits for it (type 1)
      </label>
      <FormActions className="sm:col-span-3">
        <Button type="submit" size="sm" variant="outline" disabled={isPending}>
          {values.id ? 'Save' : 'Add benefit'}
        </Button>
        {values.id && (
          <Button
            className="text-destructive-text"
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => run(() => deleteFbtBenefitAction({ id: values.id! }))}
          >
            Remove
          </Button>
        )}
        {saved && !error && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(null)}>
            Saved: taxable value ${saved}.
          </Notice>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </FormActions>
    </form>
  );
}

export function FbtCsv({
  fbtYear,
  fileName,
  rows,
}: {
  fbtYear: number;
  fileName: string;
  rows: Record<string, string | number | null>[];
}) {
  return (
    <CsvDownload
      fileName={fileName}
      rows={rows}
      label="Worksheet CSV"
      record={() => recordFbtExportAction({ fbtYear })}
    />
  );
}
