'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';

import { FormActions } from '@/components/forms/form-actions';
import { Field, fieldA11y } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';

import {
  lodgeBasAction,
  saveBasDraftAction,
  saveBasSettingsAction,
  voidBasLodgementAction,
} from '../actions';
import {
  GST_BASIS_LABELS,
  GST_FREQUENCY_LABELS,
  REPORTING_METHOD_LABELS,
  WITHHOLDING_FREQUENCY_LABELS,
  type GstBasis,
  type GstFrequency,
  type ReportingMethod,
  type WithholdingFrequency,
} from '../bas';
import { basSettingsSchema, type BasManualValues, type BasSettingsFormValues } from '../schemas';

function Check({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-start gap-2.5 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-primary" {...props} />
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

/** How and when the business reports GST, PAYG and other taxes (ADR-095). */
export function BasSettingsForm({ defaults }: { defaults: BasSettingsFormValues }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<BasSettingsFormValues, unknown, z.output<typeof basSettingsSchema>>({
    resolver: zodResolver(basSettingsSchema),
    defaultValues: defaults,
  });
  const instalments = useWatch({ control, name: 'paygInstalments' });
  const frequency = useWatch({ control, name: 'gstFrequency' });
  const basis = useWatch({ control, name: 'gstBasis' });
  const withholding = useWatch({ control, name: 'paygWithholding' });
  return (
    <form
      noValidate
      onSubmit={handleSubmit((values) =>
        run(
          () => saveBasSettingsAction(values),
          () => setSaved(true),
        ),
      )}
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className="sm:col-span-2">
        <Check label="Registered for GST" {...register('gstRegistered')} />
      </div>
      <Field
        name="gstFrequency"
        label="Reporting period"
        hint={
          frequency === 'monthly'
            ? 'Required at $20 million GST turnover or more; due the 21st of the next month'
            : frequency === 'annual'
              ? 'Only for voluntary registrations under $75,000 ($150,000 not-for-profit)'
              : 'Due 28 October, 28 February, 28 April and 28 July'
        }
      >
        <NativeSelect {...fieldA11y('gstFrequency')} {...register('gstFrequency')}>
          {(Object.keys(GST_FREQUENCY_LABELS) as GstFrequency[]).map((key) => (
            <option key={key} value={key}>
              {GST_FREQUENCY_LABELS[key]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        name="gstBasis"
        label="Accounting basis"
        hint={
          basis === 'cash'
            ? 'Only under $10 million GST turnover. GST counts when money is received or paid'
            : 'GST counts on the invoice or bill date, paid or not'
        }
      >
        <NativeSelect {...fieldA11y('gstBasis')} {...register('gstBasis')}>
          {(Object.keys(GST_BASIS_LABELS) as GstBasis[]).map((key) => (
            <option key={key} value={key}>
              {GST_BASIS_LABELS[key]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        name="reportingMethod"
        label="GST reporting method"
        hint="Simpler BAS is the default under $10 million GST turnover"
      >
        <NativeSelect {...fieldA11y('reportingMethod')} {...register('reportingMethod')}>
          {(Object.keys(REPORTING_METHOD_LABELS) as ReportingMethod[]).map((key) => (
            <option key={key} value={key}>
              {REPORTING_METHOD_LABELS[key]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="flex flex-col justify-end gap-3">
        <Check
          label="Lodged by a registered tax or BAS agent"
          hint="Uses the agent lodgment program's later due dates"
          {...register('lodgesThroughAgent')}
        />
      </div>

      <div className="flex flex-col gap-3 sm:col-span-2">
        <h3 className="text-sm font-medium">Also on the statement</h3>
        <Check
          label="PAYG withholding (W1–W5)"
          hint="Wages and tax withheld come from released payslips"
          {...register('paygWithholding')}
        />
        {withholding && frequency !== 'monthly' && (
          <Field
            name="paygWithholdingFrequency"
            label="PAYG withholding reported"
            hint="Monthly withholding puts the first two months of each quarter on an IAS, and the third on the BAS"
          >
            <NativeSelect
              {...fieldA11y('paygWithholdingFrequency')}
              {...register('paygWithholdingFrequency')}
            >
              <option value="">Quarterly, with GST (usual)</option>
              {(Object.keys(WITHHOLDING_FREQUENCY_LABELS) as WithholdingFrequency[]).map((key) => (
                <option key={key} value={key}>
                  {WITHHOLDING_FREQUENCY_LABELS[key]}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field name="paygInstalments" label="PAYG instalments">
            <NativeSelect {...fieldA11y('paygInstalments')} {...register('paygInstalments')}>
              <option value="none">None</option>
              <option value="amount">Option 1: amount from the ATO (T7)</option>
              <option value="rate">Option 2: income × rate (T1 × T2)</option>
            </NativeSelect>
          </Field>
          {instalments !== 'none' && (
            <Field
              name="paygInstalmentFrequency"
              label="Instalments paid"
              hint="Quarterly unless the ATO put you on monthly instalments"
            >
              <NativeSelect
                {...fieldA11y('paygInstalmentFrequency')}
                {...register('paygInstalmentFrequency')}
              >
                <option value="quarterly">Quarterly</option>
                <option value="monthly">Monthly</option>
              </NativeSelect>
            </Field>
          )}
          {instalments === 'amount' && (
            <Field
              name="instalmentAmount"
              label="Instalment amount (T7)"
              error={errors.instalmentAmount?.message}
            >
              <Input
                inputMode="decimal"
                {...fieldA11y('instalmentAmount', errors.instalmentAmount?.message)}
                {...register('instalmentAmount')}
              />
            </Field>
          )}
          {instalments === 'rate' && (
            <Field
              name="instalmentRate"
              label="Instalment rate % (T2)"
              error={errors.instalmentRate?.message}
            >
              <Input
                inputMode="decimal"
                {...fieldA11y('instalmentRate', errors.instalmentRate?.message)}
                {...register('instalmentRate')}
              />
            </Field>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Check label="Fuel tax credits (7C, 7D)" {...register('fuelTaxCredits')} />
          <Check label="FBT instalments (6A, 6B)" {...register('fbtInstalments')} />
          <Check label="Wine equalisation tax (1C, 1D)" {...register('wineEqualisationTax')} />
          <Check label="Luxury car tax (1E, 1F)" {...register('luxuryCarTax')} />
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:col-span-2">
        <ErrorNote error={error} onDismiss={() => setError(null)} />
        {saved && !error && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
            Saved.
          </Notice>
        )}
        <FormActions>
          <Button type="submit" disabled={isPending}>
            Save GST and BAS settings
          </Button>
        </FormActions>
      </div>
    </form>
  );
}

type ManualField = {
  key: keyof BasManualValues;
  label: string;
  hint?: string;
  options?: { value: string; label: string }[];
};

/**
 * What the statement cannot know from the books: adjustments, private use, withholding outside
 * payroll, instalment variations and other taxes. Saved as a draft; the labels follow.
 */
export function BasAdjustmentsForm({
  periodKey,
  manual,
  notes,
  sections,
}: {
  periodKey: string;
  manual: Partial<Record<keyof BasManualValues, string | null>>;
  notes: string | null;
  sections: { title: string; fields: ManualField[] }[];
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(
      sections.flatMap((section) =>
        section.fields.map((field) => [field.key, manual[field.key] ?? '']),
      ),
    ),
  );
  const [text, setText] = useState(notes ?? '');
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        run(
          () =>
            saveBasDraftAction({
              periodKey,
              manual: values as unknown as BasManualValues,
              notes: text,
            }),
          () => setSaved(true),
        );
      }}
    >
      {sections.map((section) => (
        <fieldset key={section.title} className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium">{section.title}</legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {section.fields.map((field) => (
              <Field
                key={field.key}
                name={`manual-${field.key}`}
                label={field.label}
                {...(field.hint ? { hint: field.hint } : {})}
              >
                {field.options ? (
                  <NativeSelect
                    id={`manual-${field.key}`}
                    value={values[field.key] ?? ''}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                  >
                    <option value="">Not varying</option>
                    {field.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </NativeSelect>
                ) : (
                  <Input
                    id={`manual-${field.key}`}
                    inputMode="decimal"
                    value={values[field.key] ?? ''}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [field.key]: event.target.value }))
                    }
                  />
                )}
              </Field>
            ))}
          </div>
        </fieldset>
      ))}
      <Field name="bas-notes" label="Working notes" hint="For whoever reviews or lodges this">
        <Textarea
          id="bas-notes"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {saved && !error && (
        <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
          Saved. The labels above now include these.
        </Notice>
      )}
      <FormActions>
        <Button type="submit" variant="outline" disabled={isPending}>
          {isPending ? 'Saving…' : 'Save and recalculate'}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * Records the statement as lodged with the ATO. The server works it out again and refuses if
 * label 9 moved since this page was drawn.
 */
export function LodgeBasForm({
  periodKey,
  expectedNet,
  today,
  periodStart,
  warnings,
  blocked,
  gst = true,
}: {
  periodKey: string;
  expectedNet: string;
  today: string;
  periodStart: string;
  warnings: number;
  blocked: string | null;
  /** A BAS (GST) locks the books; an IAS does not (ADR-101). */
  gst?: boolean;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [lodgedOn, setLodgedOn] = useState(today);
  const [reference, setReference] = useState('');
  const [documentId, setDocumentId] = useState('');
  const [settle, setSettle] = useState(true);
  const [acknowledged, setAcknowledged] = useState(false);
  if (blocked) {
    return <p className="text-sm text-destructive-text">{blocked}</p>;
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        run(() =>
          lodgeBasAction({
            periodKey,
            lodgedOn,
            atoReference: reference,
            atoDocumentId: documentId,
            settle,
            expectedNet,
            acknowledged: acknowledged as true,
          }),
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="lodgedOn" label="Lodged with the ATO on">
          <Input
            id="lodgedOn"
            type="date"
            min={periodStart}
            max={today}
            value={lodgedOn}
            onChange={(event) => setLodgedOn(event.target.value)}
          />
        </Field>
        <Field
          name="atoReference"
          label="Receipt ID"
          hint="Shown by the ATO when lodged; keep it as proof of lodgement"
        >
          <Input
            id="atoReference"
            maxLength={60}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </Field>
        <Field
          name="atoDocumentId"
          label="Document ID"
          hint="Printed on the ATO's activity statement"
        >
          <Input
            id="atoDocumentId"
            maxLength={40}
            value={documentId}
            onChange={(event) => setDocumentId(event.target.value)}
          />
        </Field>
      </div>
      <Check
        label="Post the settlement entry"
        hint="Moves the GST and PAYG withheld to the ATO integrated client account, with the dropped cents to BAS rounding. Record the payment to the ATO as money out to that account."
        checked={settle}
        onChange={(event) => setSettle(event.target.checked)}
      />
      <Check
        label={`${
          warnings > 0
            ? `I have looked at the ${warnings} warning${warnings === 1 ? '' : 's'}. `
            : ''
        }These are the figures lodged with the ATO${gst ? ', and the tax invoice requirements have been met' : ''}`}
        hint="As the form's declaration says: the information is true and correct, and the person lodging was authorised to make it."
        checked={acknowledged}
        onChange={(event) => setAcknowledged(event.target.checked)}
      />
      <p className="text-xs text-muted-foreground">
        {gst
          ? 'Recording locks the books up to the period’s last day. Anything entered into it later by the person who manages the books appears on the next statement.'
          : 'An IAS reports no GST, so recording it leaves the books open for the BAS. A payslip released into this period later appears on the next statement with withholding.'}
      </p>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      <FormActions>
        <ActionButton
          type="submit"
          disabled={isPending}
          reason={!acknowledged && 'Tick the box to confirm first'}
        >
          {isPending ? 'Recording…' : 'Record as lodged'}
        </ActionButton>
      </FormActions>
    </form>
  );
}

/** Voids a lodgement recorded by mistake. The record stays; its settlement is reversed. */
export function VoidBasForm({ id }: { id: string }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Void this lodgement record
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm">
      <p>
        Only for a lodgement recorded by mistake. The record stays, marked void; the settlement is
        reversed on the first open day. To correct what the ATO received, revise it with the ATO or
        adjust the next statement.
      </p>
      <Input
        aria-label="Why this lodgement is being voided"
        placeholder="Why (required)"
        maxLength={300}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      <div className="flex gap-2">
        <ActionButton
          variant="destructive"
          size="sm"
          disabled={isPending}
          reason={reason.trim().length < 3 && 'Say why first'}
          onClick={() => run(() => voidBasLodgementAction({ id, reason }))}
        >
          {isPending ? 'Voiding…' : 'Void the record'}
        </ActionButton>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
