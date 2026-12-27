'use client';

import { useState } from 'react';

import { Field, fieldA11y } from '@/components/forms/field';
import { useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';

import { setTaxFileNumberAction } from '../staff-actions';
import { taxFileNumberSchema } from '../staff-schemas';

/** Records a tax file number, or replaces one. The number on file is never sent to this form. */
export function TaxFileNumberForm({ employeeId, onFile }: { employeeId: string; onFile: boolean }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [saved, setSaved] = useState(false);

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        const parsed = taxFileNumberSchema.safeParse({ id: employeeId, taxFileNumber: value });
        if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message);
        setFieldError(undefined);
        run(
          () => setTaxFileNumberAction({ id: employeeId, taxFileNumber: value }),
          () => {
            setValue('');
            setSaved(true);
          },
        );
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <Field
          name="taxFileNumber"
          label="Tax file number (TFN)"
          hint={
            onFile
              ? 'One is on file. Enter a number only to replace it.'
              : 'Nine digits, from their TFN declaration. Stored encrypted.'
          }
          error={fieldError}
          className="sm:w-80"
        >
          <Input
            {...fieldA11y('taxFileNumber', fieldError)}
            inputMode="numeric"
            autoComplete="off"
            maxLength={11}
            placeholder={onFile ? '••• ••• •••' : '000 000 000'}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            data-sensitive
          />
        </Field>
        <ActionButton
          type="submit"
          variant="outline"
          disabled={isPending}
          reason={value.trim() === '' && 'Enter the tax file number first'}
          className="self-start sm:mt-6"
        >
          {onFile ? 'Replace TFN' : 'Save TFN'}
        </ActionButton>
      </div>
      {saved && !error && (
        <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
          TFN saved.
        </Notice>
      )}
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </form>
  );
}
