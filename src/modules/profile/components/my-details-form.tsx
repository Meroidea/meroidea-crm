'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { FormActions } from '@/components/forms/form-actions';
import { Field, fieldA11y } from '@/components/forms/field';
import { ActionButton } from '@/components/ui/action-button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { updateMyProfileAction } from '@/modules/profile/actions';
import { updateMyProfileSchema, type UpdateMyProfileInput } from '@/modules/profile/schemas';

const LOCKED = 'bg-muted text-muted-foreground';

export function MyDetailsForm({
  fullName,
  email,
  phone,
  fixed,
}: {
  fullName: string;
  email: string;
  phone: string | null;
  /** Name and phone were fixed when they accepted their contract. */
  fixed: boolean;
}) {
  const phoneFixed = fixed && phone !== null;
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<UpdateMyProfileInput, unknown, UpdateMyProfileInput>({
    // Submits what was typed; the Server Action parses it with the same schema.
    resolver: zodResolver(updateMyProfileSchema, undefined, { raw: true }),
    defaultValues: { fullName, phone: phone ?? '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setSaved(false);
    const result = await updateMyProfileAction(values);
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof UpdateMyProfileInput, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    // What was saved is the new starting point, so the form is no longer "changed".
    reset(values);
    setSaved(true);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4 sm:grid-cols-2">
      {fixed && (
        <p className="flex items-start gap-2 text-sm text-muted-foreground sm:col-span-2">
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
          Your name, email and phone were fixed when you accepted your contract.
        </p>
      )}
      <Field name="fullName" label="Full name" error={errors.fullName?.message} required={!fixed}>
        <Input
          readOnly={fixed}
          className={fixed ? LOCKED : undefined}
          autoComplete="name"
          {...fieldA11y('fullName', errors.fullName?.message)}
          {...register('fullName')}
        />
      </Field>
      <Field name="phone" label="Phone" error={errors.phone?.message}>
        <Input
          readOnly={phoneFixed}
          className={phoneFixed ? LOCKED : undefined}
          type="tel"
          autoComplete="tel"
          {...fieldA11y('phone', errors.phone?.message)}
          {...register('phone')}
        />
      </Field>
      <Field
        name="email"
        label="Email"
        hint={
          fixed
            ? 'This is how you sign in. To use another email, your employer needs to hire you again with it.'
            : 'This is how you sign in. Ask your workspace admin if it needs to change.'
        }
        className="sm:col-span-2"
      >
        <Input id="email" type="email" value={email} readOnly disabled data-sensitive />
      </Field>

      <div className="flex flex-col gap-3 sm:col-span-2">
        {!(fixed && phoneFixed) && (
          <FormActions>
            <ActionButton
              type="submit"
              disabled={isSubmitting}
              reason={!isDirty && 'Nothing has changed yet'}
            >
              {isSubmitting ? 'Saving…' : 'Save changes'}
            </ActionButton>
          </FormActions>
        )}
        {saved && !isDirty && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
            Saved
          </Notice>
        )}
        {formError && (
          <Notice tone="error" role="alert" onDismiss={() => setFormError(null)}>
            {formError}
          </Notice>
        )}
      </div>
    </form>
  );
}
