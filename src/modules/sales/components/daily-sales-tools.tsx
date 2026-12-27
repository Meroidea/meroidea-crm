'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { BookCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { FormActions } from '@/components/forms/form-actions';
import { Field, fieldA11y } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  deleteDailySaleAction,
  postDailySaleAction,
  saveDailySaleAction,
} from '@/modules/sales/actions';
import { dailySaleSchema, type DailySaleFormValues } from '@/modules/sales/schemas';

export type SaleForEdit = {
  id: string;
  businessDate: string;
  location: string;
  gross: string;
  tax: string;
  cash: string | null;
  card: string | null;
  other: string | null;
  transactions: number | null;
  notes: string | null;
  posted: boolean;
};

export type BooksChoices = {
  banks: { id: string; label: string }[];
  incomeAccounts: { id: string; label: string }[];
  taxCodes: { id: string; label: string }[];
};

/** "Add a day" and "Edit": one form for a day's takings. */
export function DailySaleDialog({
  sale,
  today,
  open,
  onOpenChange,
}: {
  sale: SaleForEdit | null;
  today: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DailySaleFormValues, unknown, DailySaleFormValues>({
    // Submits what was typed; the Server Action parses it with the same schema.
    resolver: zodResolver(dailySaleSchema, undefined, { raw: true }),
    values: {
      businessDate: sale?.businessDate ?? today,
      location: sale?.location ?? '',
      gross: sale?.gross ?? '',
      tax: sale?.tax ?? '',
      cash: sale?.cash ?? '',
      card: sale?.card ?? '',
      other: sale?.other ?? '',
      transactions: sale?.transactions === null || !sale ? '' : String(sale.transactions),
      notes: sale?.notes ?? '',
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await saveDailySaleAction({ ...values, ...(sale ? { id: sale.id } : {}) });
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof DailySaleFormValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    onOpenChange(false);
    router.refresh();
  });

  const input = (name: keyof DailySaleFormValues) => ({
    ...fieldA11y(name, errors[name]?.message),
    ...register(name),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{sale ? 'Correct this day' : 'Add a day’s takings'}</DialogTitle>
          <DialogDescription>
            {sale?.posted
              ? 'This day is in the books. Changing its date or amounts reverses that entry; post it again afterwards.'
              : 'The total taken, including tax, and how it was paid.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <Field name="businessDate" label="Day" error={errors.businessDate?.message} required>
              <Input type="date" {...input('businessDate')} />
            </Field>
            <Field name="location" label="Location or register" error={errors.location?.message}>
              <Input {...input('location')} placeholder="Optional" />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field name="gross" label="Gross takings" error={errors.gross?.message} required>
              <Input inputMode="decimal" {...input('gross')} placeholder="0.00" />
            </Field>
            <Field name="tax" label="Tax included" error={errors.tax?.message}>
              <Input inputMode="decimal" {...input('tax')} placeholder="0.00" />
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field name="cash" label="Cash" error={errors.cash?.message}>
              <Input inputMode="decimal" {...input('cash')} />
            </Field>
            <Field name="card" label="Card" error={errors.card?.message}>
              <Input inputMode="decimal" {...input('card')} />
            </Field>
            <Field name="other" label="Other" error={errors.other?.message}>
              <Input inputMode="decimal" {...input('other')} />
            </Field>
          </div>
          <Field name="transactions" label="Sales made" error={errors.transactions?.message}>
            <Input inputMode="numeric" {...input('transactions')} placeholder="Optional" />
          </Field>
          <Field name="notes" label="Notes" error={errors.notes?.message}>
            <Textarea rows={2} {...input('notes')} />
          </Field>
          <ErrorNote error={formError} onDismiss={() => setFormError(null)} />
          <FormActions>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : 'Save'}
            </Button>
          </FormActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AddDailySaleButton({ today }: { today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Add a day
      </Button>
      <DailySaleDialog sale={null} today={today} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** Edit, post to the books and remove, for one day. */
export function DailySaleActions({
  sale,
  today,
  canRecord,
  books,
}: {
  sale: SaleForEdit;
  today: string;
  canRecord: boolean;
  books: BooksChoices | null;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [editing, setEditing] = useState(false);
  const [posting, setPosting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [choice, setChoice] = useState({
    bankAccountId: books?.banks[0]?.id ?? '',
    incomeAccountId: books?.incomeAccounts[0]?.id ?? '',
    taxCodeId: books?.taxCodes[0]?.id ?? '',
  });
  if (!canRecord) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {books && !sale.posted && (
        <Button size="sm" variant="outline" disabled={isPending} onClick={() => setPosting(true)}>
          <BookCheck aria-hidden /> Post
        </Button>
      )}
      <Button
        size="icon"
        variant="ghost"
        aria-label="Correct this day"
        onClick={() => setEditing(true)}
      >
        <Pencil aria-hidden />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label="Remove this day"
        onClick={() => setRemoving(true)}
      >
        <Trash2 aria-hidden />
      </Button>
      <ErrorNote size="sm" error={error} onDismiss={() => setError(null)} />
      <DailySaleDialog sale={sale} today={today} open={editing} onOpenChange={setEditing} />

      <Dialog open={posting} onOpenChange={setPosting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Post {sale.businessDate} to the books</DialogTitle>
            <DialogDescription>
              Recorded as money in: the gross into the bank account, as income, with the tax worked
              out from the tax code.
            </DialogDescription>
          </DialogHeader>
          {books && (
            <div className="flex flex-col gap-3">
              <Field name={`bank-${sale.id}`} label="Bank account">
                <NativeSelect
                  id={`bank-${sale.id}`}
                  value={choice.bankAccountId}
                  onChange={(event) => setChoice({ ...choice, bankAccountId: event.target.value })}
                >
                  {books.banks.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field name={`income-${sale.id}`} label="Income account">
                <NativeSelect
                  id={`income-${sale.id}`}
                  value={choice.incomeAccountId}
                  onChange={(event) =>
                    setChoice({ ...choice, incomeAccountId: event.target.value })
                  }
                >
                  {books.incomeAccounts.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field name={`tax-${sale.id}`} label="Tax code for taxed sales">
                <NativeSelect
                  id={`tax-${sale.id}`}
                  value={choice.taxCodeId}
                  onChange={(event) => setChoice({ ...choice, taxCodeId: event.target.value })}
                >
                  <option value="">No tax</option>
                  {books.taxCodes.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Button
                className="self-end"
                disabled={isPending}
                onClick={() =>
                  run(
                    () => postDailySaleAction({ id: sale.id, ...choice }),
                    () => setPosting(false),
                  )
                }
              >
                {isPending ? 'Posting…' : 'Post to the books'}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {sale.businessDate}?</AlertDialogTitle>
            <AlertDialogDescription>
              {sale.posted
                ? 'Its entry in the books is reversed (the original stays on record).'
                : 'It is removed from Daily sales.'}{' '}
              A point of sale sending this day again does not bring it back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={isPending}
              onClick={() =>
                run(
                  () => deleteDailySaleAction({ id: sale.id }),
                  () => setRemoving(false),
                )
              }
            >
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
