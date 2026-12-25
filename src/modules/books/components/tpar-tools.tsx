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

import {
  deleteTparPayeeAction,
  recordTparExportAction,
  saveTparPayeeAction,
  setTparExclusionAction,
} from '../actions';

export type PayeeFormValues = {
  id: string | null;
  name: string;
  abn: string;
  addressLine1: string;
  addressLine2: string;
  suburb: string;
  state: string;
  postcode: string;
  phone: string;
  reportable: boolean;
};

const STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT', 'OTH'];

/** A contractor's details for the report (ADR-103). */
export function TparPayeeForm({ initial }: { initial: PayeeFormValues }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(false);
  const set = <K extends keyof PayeeFormValues>(key: K, value: PayeeFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const id = values.id ?? 'new';
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        run(
          () => saveTparPayeeAction({ ...values, state: values.state as 'NSW' }),
          () => setSaved(true),
        );
      }}
    >
      <Field name={`payee-name-${id}`} label="Name, as on their bills">
        <Input
          id={`payee-name-${id}`}
          value={values.name}
          maxLength={200}
          onChange={(event) => set('name', event.target.value)}
        />
      </Field>
      <Field name={`payee-abn-${id}`} label="ABN">
        <Input
          id={`payee-abn-${id}`}
          inputMode="numeric"
          value={values.abn}
          onChange={(event) => set('abn', event.target.value)}
        />
      </Field>
      <Field name={`payee-phone-${id}`} label="Phone">
        <Input
          id={`payee-phone-${id}`}
          value={values.phone}
          maxLength={20}
          onChange={(event) => set('phone', event.target.value)}
        />
      </Field>
      <Field name={`payee-line1-${id}`} label="Address">
        <Input
          id={`payee-line1-${id}`}
          value={values.addressLine1}
          maxLength={120}
          onChange={(event) => set('addressLine1', event.target.value)}
        />
      </Field>
      <Field name={`payee-line2-${id}`} label="Address line 2">
        <Input
          id={`payee-line2-${id}`}
          value={values.addressLine2}
          maxLength={120}
          onChange={(event) => set('addressLine2', event.target.value)}
        />
      </Field>
      <Field name={`payee-suburb-${id}`} label="Suburb">
        <Input
          id={`payee-suburb-${id}`}
          value={values.suburb}
          maxLength={60}
          onChange={(event) => set('suburb', event.target.value)}
        />
      </Field>
      <Field name={`payee-state-${id}`} label="State">
        <NativeSelect
          id={`payee-state-${id}`}
          value={values.state}
          onChange={(event) => set('state', event.target.value)}
        >
          <option value="">Choose</option>
          {STATES.map((state) => (
            <option key={state} value={state}>
              {state === 'OTH' ? 'Overseas' : state}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field name={`payee-postcode-${id}`} label="Postcode">
        <Input
          id={`payee-postcode-${id}`}
          inputMode="numeric"
          maxLength={4}
          value={values.postcode}
          onChange={(event) => set('postcode', event.target.value)}
        />
      </Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input
          type="checkbox"
          checked={values.reportable}
          onChange={(event) => set('reportable', event.target.checked)}
        />
        Paid for services the report covers
      </label>
      <FormActions className="sm:col-span-3">
        <Button type="submit" size="sm" variant="outline" disabled={isPending}>
          Save
        </Button>
        {values.id && (
          <Button
            className="text-destructive-text"
            type="button"
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => run(() => deleteTparPayeeAction({ id: values.id! }))}
          >
            Remove
          </Button>
        )}
        {saved && !error && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
            Saved.
          </Notice>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </FormActions>
    </form>
  );
}

/** Sorting a name paid this year into a reportable contractor or not, in one click. */
export function SortPayeeButtons({ name }: { name: string }) {
  const { run, error, isPending, setError } = useActionRunner();
  const save = (reportable: boolean) =>
    run(() =>
      saveTparPayeeAction({
        id: null,
        name,
        abn: '',
        addressLine1: '',
        addressLine2: '',
        suburb: '',
        state: '',
        postcode: '',
        phone: '',
        reportable,
      }),
    );
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button size="sm" variant="outline" disabled={isPending} onClick={() => save(true)}>
        Contractor to report
      </Button>
      <Button size="sm" variant="ghost" disabled={isPending} onClick={() => save(false)}>
        Not reportable
      </Button>
      <ErrorNote size="sm" error={error} onDismiss={() => setError(null)} />
    </div>
  );
}

/** Leaving a payment off the report (materials only), or bringing it back. */
export function ExclusionToggle({
  source,
  sourceId,
  excluded,
}: {
  source: 'bill' | 'entry';
  sourceId: string;
  excluded: string | null;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [reason, setReason] = useState('Materials only');
  if (excluded) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Left off: {excluded}</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={isPending}
          onClick={() => run(() => setTparExclusionAction({ source, sourceId, reason: null }))}
        >
          Report it
        </Button>
        <ErrorNote size="sm" error={error} onDismiss={() => setError(null)} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect
        aria-label="Why it is left off"
        className="h-8 w-56"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      >
        <option>Materials only</option>
        <option>Labour incidental to materials</option>
        <option>Not for services the report covers</option>
      </NativeSelect>
      <Button
        size="sm"
        variant="ghost"
        disabled={isPending}
        onClick={() => run(() => setTparExclusionAction({ source, sourceId, reason }))}
      >
        Leave off
      </Button>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </div>
  );
}

export function TparCsv({
  yearStart,
  fileName,
  rows,
}: {
  yearStart: string;
  fileName: string;
  rows: Record<string, string | number | null>[];
}) {
  return (
    <CsvDownload
      fileName={fileName}
      rows={rows}
      label="Report CSV"
      record={() => recordTparExportAction({ yearStart })}
    />
  );
}
