'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Ban, FileOutput, Plus, Send, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';

import { useLeaveForm } from '@/components/layout/scroll-memory';
import { FormActions } from '@/components/forms/form-actions';
import { Field, fieldA11y } from '@/components/forms/field';
import { SearchSelect, type SearchOption } from '@/components/forms/search-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice, MessageNotice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { formatMoney } from '@/lib/format';
import { failed, succeeded, type NoticeMessage } from '@/lib/notice-message';
import { searchContactOptionsAction } from '@/modules/contacts/actions';
import { centsToMoney, lineCents, taxCents } from '@/modules/invoices/line-preview';
import {
  deleteQuoteAction,
  markQuoteSentAction,
  raiseInvoiceFromQuoteAction,
  saveQuoteAction,
  sendQuoteAction,
  withdrawQuoteAction,
} from '@/modules/quotes/actions';
import { saveQuoteSchema, type QuoteFormValues } from '@/modules/quotes/schemas';
import type { QuoteDetail, QuoteStatus } from '@/modules/quotes/types';

async function searchContacts(q: string): Promise<SearchOption[]> {
  const result = await searchContactOptionsAction({ q });
  return result.ok ? result.data : [];
}

/** The first step of a new quote: choose who it is for. */
export function QuoteContactPicker({ label }: { label: string }) {
  const router = useRouter();
  return (
    <div className="flex max-w-md flex-col gap-2 rounded-xl border bg-card p-5">
      <p className="text-sm font-medium">Who is the quote for?</p>
      <SearchSelect
        value=""
        ariaLabel={label}
        placeholder={`Search ${label.toLowerCase()}…`}
        search={searchContacts}
        onChange={(value) => {
          if (value) router.push(`/quotes/new?contactId=${value}`);
        }}
      />
    </div>
  );
}

type Defaults = {
  contactId: string;
  opportunityId: string | null;
  customerName: string;
  customerEmail: string | null;
  fromDetails: string;
  issueDate: string;
  validUntil: string;
  taxRate: string;
};

export function QuoteEditor({
  quote,
  defaults,
  currency,
  contactName,
  opportunities,
}: {
  quote?: QuoteDetail;
  defaults: Defaults;
  currency: string;
  contactName: string;
  opportunities: { id: string; name: string }[];
}) {
  const router = useRouter();
  const leave = useLeaveForm();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<QuoteFormValues, unknown, QuoteFormValues>({
    resolver: zodResolver(saveQuoteSchema, undefined, { raw: true }),
    defaultValues: {
      id: quote?.id,
      contactId: quote?.contactId ?? defaults.contactId,
      opportunityId: quote?.opportunityId ?? defaults.opportunityId ?? '',
      title: quote?.title ?? '',
      customerName: quote?.customerName ?? defaults.customerName,
      customerEmail: quote?.customerEmail ?? defaults.customerEmail ?? '',
      fromDetails: quote?.fromDetails ?? defaults.fromDetails,
      issueDate: quote?.issueDate ?? defaults.issueDate,
      validUntil: quote?.validUntil ?? defaults.validUntil,
      taxRate: quote ? String(Number(quote.taxRate)) : defaults.taxRate,
      notes: quote?.notes ?? '',
      lines: quote?.lines.map((line) => ({
        description: line.description,
        quantity: String(Number(line.quantity)),
        unitPrice: line.unitPrice,
      })) ?? [{ description: '', quantity: '1', unitPrice: '' }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const [lines, taxRate] = useWatch({ control, name: ['lines', 'taxRate'] });

  const subtotal = (lines ?? []).reduce(
    (sum, line) => sum + (lineCents(line?.unitPrice ?? '', line?.quantity ?? '') ?? 0n),
    0n,
  );
  const tax = taxCents(subtotal, taxRate);

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await saveQuoteAction(values);
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof QuoteFormValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    leave.saved(`/quotes/${result.data.id}`);
    router.refresh();
  });

  const input = (
    name: 'title' | 'customerName' | 'customerEmail' | 'issueDate' | 'validUntil' | 'taxRate',
  ) => ({
    ...fieldA11y(name, errors[name]?.message),
    ...register(name),
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <section className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-muted-foreground">For</span>
          <span className="font-medium" data-sensitive>
            {contactName}
          </span>
        </div>
        <Field name="title" label="What it is for" error={errors.title?.message} required>
          <Input autoComplete="off" {...input('title')} />
        </Field>
        <Field name="opportunityId" label="Opportunity" error={errors.opportunityId?.message}>
          <select
            className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            {...fieldA11y('opportunityId', errors.opportunityId?.message)}
            {...register('opportunityId')}
          >
            <option value="">None</option>
            {opportunities.map((opportunity) => (
              <option key={opportunity.id} value={opportunity.id}>
                {opportunity.name}
              </option>
            ))}
          </select>
        </Field>
        <Field
          name="customerName"
          label="Addressed to"
          error={errors.customerName?.message}
          required
        >
          <Input autoComplete="off" {...input('customerName')} />
        </Field>
        <Field
          name="customerEmail"
          label="Customer email"
          hint="Needed to email the quote"
          error={errors.customerEmail?.message}
        >
          <Input type="email" autoComplete="off" {...input('customerEmail')} />
        </Field>
        <Field name="issueDate" label="Quote date" error={errors.issueDate?.message} required>
          <Input type="date" {...input('issueDate')} />
        </Field>
        <Field name="validUntil" label="Valid until" error={errors.validUntil?.message} required>
          <Input type="date" {...input('validUntil')} />
        </Field>
        <div className="sm:col-span-2">
          <Field
            name="fromDetails"
            label="Your business details"
            hint="Name, business number and address, as shown on the quote"
            error={errors.fromDetails?.message}
          >
            <Textarea rows={3} {...fieldA11y('fromDetails')} {...register('fromDetails')} />
          </Field>
        </div>
      </section>

      <section className="rounded-xl border bg-card">
        <header className="border-b bg-muted/40 px-4 py-2.5 text-sm font-medium">Lines</header>
        <ul className="divide-y">
          {fields.map((field, index) => {
            const line = lines?.[index];
            const cents = lineCents(line?.unitPrice ?? '', line?.quantity ?? '');
            const lineErrors = errors.lines?.[index];
            const problem =
              lineErrors?.description ?? lineErrors?.quantity ?? lineErrors?.unitPrice;
            return (
              <li key={field.id} className="flex flex-wrap items-start gap-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <Input
                    aria-label={`Line ${index + 1} description`}
                    aria-invalid={Boolean(lineErrors?.description)}
                    placeholder="Description"
                    {...register(`lines.${index}.description`)}
                  />
                </div>
                <Input
                  aria-label={`Line ${index + 1} quantity`}
                  aria-invalid={Boolean(lineErrors?.quantity)}
                  inputMode="decimal"
                  placeholder="Qty"
                  className="w-20 text-right tabular-nums"
                  {...register(`lines.${index}.quantity`)}
                />
                <Input
                  aria-label={`Line ${index + 1} price`}
                  aria-invalid={Boolean(lineErrors?.unitPrice)}
                  inputMode="decimal"
                  placeholder="Price"
                  className="w-28 text-right tabular-nums"
                  {...register(`lines.${index}.unitPrice`)}
                />
                <span className="w-24 py-2 text-right text-sm font-medium tabular-nums">
                  {cents === null ? '' : formatMoney(centsToMoney(cents), currency)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove line ${index + 1}`}
                  disabled={fields.length === 1}
                  onClick={() => remove(index)}
                >
                  <Trash2 aria-hidden />
                </Button>
                {problem && (
                  <p className="w-full text-sm text-destructive-text">{problem.message}</p>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-start justify-between gap-4 border-t px-4 py-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => append({ description: '', quantity: '1', unitPrice: '' })}
          >
            <Plus aria-hidden /> Add line
          </Button>
          <dl className="grid w-full max-w-xs grid-cols-2 items-center gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="text-right tabular-nums">
              {formatMoney(centsToMoney(subtotal), currency)}
            </dd>
            <dt className="flex items-center gap-2 text-muted-foreground">
              <label htmlFor="taxRate">Tax %</label>
              <Input inputMode="decimal" className="h-8 w-16 text-right" {...input('taxRate')} />
            </dt>
            <dd className="text-right tabular-nums">{formatMoney(centsToMoney(tax), currency)}</dd>
            <dt className="border-t pt-2 font-semibold">Total</dt>
            <dd className="border-t pt-2 text-right text-lg font-semibold tabular-nums">
              {formatMoney(centsToMoney(subtotal + tax), currency)}
            </dd>
          </dl>
        </div>
        {errors.taxRate && (
          <p className="px-4 pb-3 text-sm text-destructive-text">{errors.taxRate.message}</p>
        )}
      </section>

      <Field
        name="notes"
        label="Notes on the quote"
        hint="Scope, terms, what is not included"
        error={errors.notes?.message}
      >
        <Textarea rows={4} {...fieldA11y('notes')} {...register('notes')} />
      </Field>

      {formError && (
        <Notice tone="error" role="alert" onDismiss={() => setFormError(null)}>
          {formError}
        </Notice>
      )}
      <FormActions sticky>
        <Button type="button" variant="outline" onClick={() => leave.cancel('/quotes')}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {quote ? 'Save draft' : 'Create draft'}
        </Button>
      </FormActions>
    </form>
  );
}

type Result = { ok: true; data: unknown } | { ok: false; error: { message: string } };

export function QuoteActions({
  id,
  status,
  expired,
  hasInvoice,
  canInvoice,
}: {
  id: string;
  status: QuoteStatus;
  expired: boolean;
  hasInvoice: boolean;
  canInvoice: boolean;
}) {
  const router = useRouter();
  const [note, setNote] = useState<NoticeMessage | null>(null);
  const [isPending, startTransition] = useTransition();

  const run = (
    action: () => Promise<Result>,
    confirm?: string,
    after?: (data: unknown) => void,
  ) => {
    if (confirm && !window.confirm(confirm)) return;
    startTransition(async () => {
      setNote(null);
      const result = await action();
      if (!result.ok) return setNote(failed(result.error.message));
      const data = result.data as { sent?: boolean; reason?: string | null; withPortal?: boolean };
      if (data.sent === false) setNote(failed(data.reason ?? 'It could not be sent.'));
      else if (data.sent) {
        setNote(
          succeeded(
            data.withPortal
              ? 'Emailed to the customer with a link to accept or decline it online.'
              : 'Emailed to the customer. They can reply to accept it.',
          ),
        );
      }
      if (after) after(result.data);
      else router.refresh();
    });
  };

  return (
    <div className="no-print flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {(status === 'draft' || (status === 'sent' && !expired)) && (
          <Button disabled={isPending} onClick={() => run(() => sendQuoteAction({ id }))}>
            <Send aria-hidden /> {status === 'sent' ? 'Email again' : 'Email to customer'}
          </Button>
        )}
        {status === 'draft' && !expired && (
          <Button
            variant="outline"
            disabled={isPending}
            onClick={() => run(() => markQuoteSentAction({ id }))}
          >
            Mark as sent
          </Button>
        )}
        {status === 'accepted' && !hasInvoice && canInvoice && (
          <Button
            disabled={isPending}
            onClick={() =>
              run(
                () => raiseInvoiceFromQuoteAction({ id }),
                undefined,
                (data) => {
                  router.push(`/invoices/${(data as { invoiceId: string }).invoiceId}`);
                },
              )
            }
          >
            <FileOutput aria-hidden /> Turn into an invoice
          </Button>
        )}
        {status === 'sent' && (
          <Button
            variant="outline"
            disabled={isPending}
            onClick={() =>
              run(
                () => withdrawQuoteAction({ id }),
                'Withdraw this quote? The customer will no longer be able to accept it.',
              )
            }
          >
            <Ban aria-hidden /> Withdraw
          </Button>
        )}
        {(status === 'draft' || status === 'declined' || status === 'withdrawn') && (
          <Button
            variant="outline"
            className="text-destructive-text"
            disabled={isPending}
            onClick={() =>
              run(
                () => deleteQuoteAction({ id }),
                'Remove this quote?',
                () => router.replace('/quotes'),
              )
            }
          >
            <Trash2 aria-hidden /> Remove
          </Button>
        )}
      </div>
      <MessageNotice message={note} onDismiss={() => setNote(null)} />
    </div>
  );
}
