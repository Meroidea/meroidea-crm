'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Field, fieldA11y } from '@/components/forms/field';
import { announceNavigation } from '@/components/motion/navigation-progress';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { submitDateOfBirthAction } from '@/modules/age/actions';

export function DateOfBirthForm() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await submitDateOfBirthAction({ dateOfBirth: value });
          if (!result.ok) {
            const problem = result.error.fieldErrors?.dateOfBirth?.[0];
            setFieldError(problem);
            setError(problem ? null : result.error.message);
            return;
          }
          if (result.data.oldEnough) {
            announceNavigation();
            router.replace('/dashboard');
          }
          router.refresh();
        });
      }}
    >
      <Field name="dateOfBirth" label="Date of birth" error={fieldError} required>
        <Input
          type="date"
          autoComplete="bday"
          min="1900-01-01"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          {...fieldA11y('dateOfBirth', fieldError)}
        />
      </Field>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <Button type="submit" size="lg" disabled={isPending}>
        {isPending ? 'Saving…' : 'Continue'}
      </Button>
    </form>
  );
}
