'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Lock, UserMinus, UserX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { FormActions } from '@/components/forms/form-actions';
import { NativeSelect } from '@/components/forms/native-select';
import { Field, fieldA11y } from '@/components/forms/field';
import { FormSection } from '@/components/forms/form-section';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { CESSATION_TYPES } from '@/modules/payroll/stp';
import {
  endEmploymentAction,
  removePendingHireAction,
  updateEmployeeProfileAction,
} from '@/modules/hiring/staff-actions';
import { updateProfileSchema, type ProfileFormValues } from '@/modules/hiring/staff-schemas';
import { ageOn } from '@/lib/age';
import type { DepartmentRow, EmployeeDetail } from '@/modules/hiring/types';

/** What nobody can change after acceptance, and the way to use another email (ADR-134). */
export function FixedDetailsNote({ ended }: { ended: boolean }) {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        Name, email and phone were fixed when they accepted their contract. To use another email,{' '}
        {ended ? '' : 'end their employment and '}
        <Link href="/staff/new" className="text-primary underline underline-offset-4">
          hire them again
        </Link>{' '}
        as a new staff member.
      </span>
    </p>
  );
}

function FixedDetails({ employee }: { employee: EmployeeDetail }) {
  const rows = [
    ['Legal name', `${employee.firstName} ${employee.lastName}`],
    ['Email', employee.email],
    ...(employee.phone ? [['Phone', employee.phone]] : []),
  ];
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4 sm:col-span-2">
      <dl className="flex flex-col gap-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-4">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium break-all" data-sensitive>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <FixedDetailsNote ended={employee.status === 'ended'} />
    </div>
  );
}

export function ProfileForm({
  employee,
  departments,
  today,
  minimumUserAge,
  onSaved,
  onCancel,
}: {
  employee: EmployeeDetail;
  departments: DepartmentRow[];
  /** Today's calendar date in the workspace timezone, for showing an age. */
  today: string;
  /** Younger than this and they cannot use a login here (ADR-131). */
  minimumUserAge: number;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const fixed = employee.detailsFixed;
  // A number that was never recorded can be added, once.
  const phoneFixed = fixed && employee.phone !== null;
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ProfileFormValues, unknown, ProfileFormValues>({
    // Submits what was typed; the Server Action parses it with the same schema.
    resolver: zodResolver(updateProfileSchema, undefined, { raw: true }),
    defaultValues: {
      id: employee.id,
      firstName: employee.firstName,
      lastName: employee.lastName,
      preferredName: employee.preferredName ?? '',
      email: employee.email,
      phone: employee.phone ?? '',
      dateOfBirth: employee.dateOfBirth ?? '',
      address: employee.address ?? '',
      departmentId: employee.departmentId ?? '',
      emergencyContactName: employee.emergencyContactName ?? '',
      emergencyContactRelationship: employee.emergencyContactRelationship ?? '',
      emergencyContactPhone: employee.emergencyContactPhone ?? '',
    },
  });
  const dateOfBirth = useWatch({ control, name: 'dateOfBirth' });
  const age = typeof dateOfBirth === 'string' ? ageOn(dateOfBirth, today) : null;

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await updateEmployeeProfileAction(values);
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof ProfileFormValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    onSaved();
    router.refresh();
  });

  const input = (name: keyof ProfileFormValues) => ({
    ...fieldA11y(name, errors[name]?.message),
    ...register(name),
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FormSection title="Name and contact" description="Legal names appear on contracts.">
        {fixed ? (
          <FixedDetails employee={employee} />
        ) : (
          <>
            <Field name="firstName" label="First name" error={errors.firstName?.message} required>
              <Input autoComplete="off" {...input('firstName')} />
            </Field>
            <Field name="lastName" label="Last name" error={errors.lastName?.message} required>
              <Input autoComplete="off" {...input('lastName')} />
            </Field>
          </>
        )}
        <Field
          name="preferredName"
          label="Preferred name"
          hint="Used in lists and rosters instead of the legal name"
          error={errors.preferredName?.message}
          className="sm:col-span-2"
        >
          <Input autoComplete="off" {...input('preferredName')} />
        </Field>
        {!fixed && (
          <Field name="email" label="Email" error={errors.email?.message} required>
            <Input type="email" autoComplete="off" {...input('email')} />
          </Field>
        )}
        {!phoneFixed && (
          <Field
            name="phone"
            label="Phone"
            hint={fixed ? 'Check it before saving: it can only be added once' : undefined}
            error={errors.phone?.message}
          >
            <Input type="tel" autoComplete="off" {...input('phone')} />
          </Field>
        )}
        <Field
          name="address"
          label="Address"
          error={errors.address?.message}
          className="sm:col-span-2"
        >
          <Textarea rows={2} autoComplete="off" {...input('address')} />
        </Field>
      </FormSection>

      <FormSection title="About" description="Where they sit and the basics payroll asks for.">
        <Field name="departmentId" label="Department" error={errors.departmentId?.message}>
          <NativeSelect {...input('departmentId')}>
            <option value="">Unassigned</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field
          name="dateOfBirth"
          label="Date of birth"
          hint={
            age === null || age < 0
              ? undefined
              : age < minimumUserAge
                ? `Age: ${age}. Logins here are for people ${minimumUserAge} or older, so they can’t sign in.`
                : `Age: ${age}`
          }
          error={errors.dateOfBirth?.message}
        >
          <Input type="date" max={today} {...input('dateOfBirth')} />
        </Field>
      </FormSection>

      <FormSection
        title="Emergency contact"
        description="Who to call if something happens at work."
      >
        <Field
          name="emergencyContactName"
          label="Name"
          error={errors.emergencyContactName?.message}
        >
          <Input autoComplete="off" {...input('emergencyContactName')} />
        </Field>
        <Field
          name="emergencyContactRelationship"
          label="Relationship"
          error={errors.emergencyContactRelationship?.message}
        >
          <Input autoComplete="off" {...input('emergencyContactRelationship')} />
        </Field>
        <Field
          name="emergencyContactPhone"
          label="Phone"
          error={errors.emergencyContactPhone?.message}
        >
          <Input type="tel" autoComplete="off" {...input('emergencyContactPhone')} />
        </Field>
      </FormSection>

      <FormActions>
        <ActionButton
          type="submit"
          disabled={isSubmitting}
          reason={!isDirty && 'Nothing has changed yet'}
        >
          Save changes
        </ActionButton>
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onCancel}>
          Cancel
        </Button>
        {formError && (
          <Notice tone="error" role="alert" onDismiss={() => setFormError(null)}>
            {formError}
          </Notice>
        )}
      </FormActions>
    </form>
  );
}

/** Ending someone's employment is deliberate: it asks for the last day and confirms first. */
export function EndEmployment({
  employeeId,
  name,
  today,
}: {
  employeeId: string;
  name: string;
  today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [endedOn, setEndedOn] = useState(today);
  const [reason, setReason] = useState('');
  const [cessationType, setCessationType] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const result = await endEmploymentAction({
        id: employeeId,
        endedOn,
        reason,
        cessationType: cessationType as 'V',
      });
      if (!result.ok) return setError(result.error.message);
      setOpen(false);
      router.refresh();
    });

  return (
    <>
      <Button variant="outline" className="text-destructive-text" onClick={() => setOpen(true)}>
        <UserX aria-hidden /> End employment
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>End {name}’s employment?</AlertDialogTitle>
            <AlertDialogDescription>
              Their record, contracts and payroll details are kept. They move to the Ended list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ended-on">Last day</Label>
              <Input
                id="ended-on"
                type="date"
                value={endedOn}
                onChange={(event) => setEndedOn(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cessation-type">Why it ended (reported to the ATO)</Label>
              <NativeSelect
                id="cessation-type"
                value={cessationType}
                onChange={(event) => setCessationType(event.target.value)}
              >
                <option value="">Choose…</option>
                {Object.entries(CESSATION_TYPES).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="end-reason">Notes (optional)</Label>
              <Input
                id="end-reason"
                value={reason}
                maxLength={300}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {error && (
              <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
                {error}
              </Notice>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <ActionButton
              variant="destructive"
              disabled={isPending}
              reason={
                !endedOn ? 'Choose their last day' : !cessationType && 'Choose why they are leaving'
              }
              onClick={confirm}
            >
              End employment
            </ActionButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Someone hired who never started (offer declined, withdrawn or never sent) leaves the list. */
export function RemovePendingHire({ employeeId, name }: { employeeId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const result = await removePendingHireAction({ id: employeeId });
      if (!result.ok) return setError(result.error.message);
      setOpen(false);
      router.replace('/staff');
      router.refresh();
    });

  return (
    <>
      <Button variant="outline" className="text-destructive-text" onClick={() => setOpen(true)}>
        <UserMinus aria-hidden /> Remove this hire
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name} from your staff?</AlertDialogTitle>
            <AlertDialogDescription>
              They never accepted an offer, so they never started. They leave the staff list and
              headcount; the removal is kept in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={isPending} onClick={confirm}>
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Jump straight to another person's profile, keeping the section being looked at. */
export function EmployeeSwitcher({
  currentId,
  section,
  people,
}: {
  currentId: string;
  /** Kept when switching, with the tab: `documents&tab=notes`. */
  section: string;
  people: { id: string; name: string }[];
}) {
  const router = useRouter();
  return (
    <div className="flex w-full flex-col gap-1.5 sm:w-auto">
      <Label htmlFor="switch-employee" className="text-xs text-muted-foreground">
        Switch employee
      </Label>
      <NativeSelect
        id="switch-employee"
        className="w-full sm:w-52"
        value={currentId}
        onChange={(event) => router.push(`/staff/${event.target.value}?section=${section}`)}
      >
        {people.map((person) => (
          <option key={person.id} value={person.id}>
            {person.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
