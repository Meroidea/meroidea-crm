'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { useLeaveForm } from '@/components/layout/scroll-memory';
import { FormActions } from '@/components/forms/form-actions';
import { Field, fieldA11y } from '@/components/forms/field';
import { FormSection } from '@/components/forms/form-section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import type { Label as ObjectLabel } from '@/lib/tenant/labels';
import {
  createOrganizationAction,
  updateOrganizationAction,
} from '@/modules/organizations/actions';
import {
  organizationFieldsSchema,
  type OrganizationFormValues,
} from '@/modules/organizations/schemas';

export function OrganizationForm({
  organizationId,
  defaults,
  label,
  knownTypes,
}: {
  organizationId?: string;
  defaults: OrganizationFormValues;
  label: ObjectLabel;
  knownTypes: string[];
}) {
  const router = useRouter();
  const leave = useLeaveForm();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<OrganizationFormValues, unknown, OrganizationFormValues>({
    // Submits what was typed; the Server Action parses it with the same schema.
    resolver: zodResolver(organizationFieldsSchema, undefined, { raw: true }),
    defaultValues: defaults,
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = organizationId
      ? await updateOrganizationAction({ ...values, id: organizationId })
      : await createOrganizationAction(values);
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof OrganizationFormValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    leave.saved(`/organizations/${result.data.id}`);
    router.refresh();
  });

  const text = (
    name: keyof OrganizationFormValues,
    fieldLabel: string,
    extra: { type?: string; hint?: string; required?: boolean; maxLength?: number } = {},
  ) => (
    <Field
      name={name}
      label={fieldLabel}
      error={errors[name]?.message}
      hint={extra.hint}
      required={extra.required}
    >
      <Input
        type={extra.type ?? 'text'}
        maxLength={extra.maxLength}
        autoComplete="off"
        {...fieldA11y(name, errors[name]?.message)}
        {...register(name)}
      />
    </Field>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormSection title="About" description="Name, type and contact details.">
        {text('name', 'Name', { required: true })}
        <Field
          name="type"
          label="Type"
          hint="e.g. partner, supplier, client. Use your own words."
          error={errors.type?.message}
        >
          <Input
            list="organization-types"
            autoComplete="off"
            {...fieldA11y('type', errors.type?.message)}
            {...register('type')}
          />
          <datalist id="organization-types">
            {knownTypes.map((type) => (
              <option key={type} value={type} />
            ))}
          </datalist>
        </Field>
        {text('website', 'Website', { type: 'url', hint: 'https://…' })}
      </FormSection>
      <FormSection title="Contact details">
        {text('email', 'Email', { type: 'email' })}
        {text('phone', 'Phone', { type: 'tel' })}
        {text('addressLine', 'Address')}
        {text('city', 'City')}
        {text('region', 'State / region')}
        {text('country', 'Country', { hint: '2-letter code, e.g. AU', maxLength: 2 })}
      </FormSection>

      {formError && (
        <Notice tone="error" role="alert" onDismiss={() => setFormError(null)}>
          {formError}
        </Notice>
      )}

      <FormActions sticky>
        <Button type="button" variant="ghost" onClick={() => leave.cancel('/organizations')}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting
            ? 'Saving…'
            : organizationId
              ? 'Save changes'
              : `Create ${label.singular.toLowerCase()}`}
        </Button>
      </FormActions>
    </form>
  );
}
