'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Field, fieldA11y } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { saveCalendarEntryAction } from '@/modules/calendar/actions';
import type { ShareOptions } from '@/modules/calendar/entries-query';
import {
  calendarEntrySchema,
  ENTRY_KIND_LABELS,
  ENTRY_KINDS,
  isMoment,
  REPEAT_LABELS,
  REPEATS,
  type Audience,
  type CalendarEntryValues,
  type EntryKind,
} from '@/modules/calendar/schemas';
import type { CalendarEntry } from '@/modules/calendar/types';

const AUDIENCE_LABELS: Record<Audience, string> = {
  me: 'Only me',
  people: 'People I choose',
  roles: 'Everyone in a role',
  everyone: 'Everyone in the business',
};

const AUDIENCE_HINTS: Record<Audience, string> = {
  me: 'Nobody else can see it, including the Admin.',
  people: 'Only you and the people you choose can see it. They are told about it.',
  roles: 'People who manage the calendar can see it too.',
  everyone: 'Everyone who can open the calendar sees it.',
};

/** Nine in the morning, or the next full hour for a reminder today: an earlier one is no use. */
function firstTime(kind: EntryKind, day: string): string {
  if (kind === 'note') return '';
  const now = new Date();
  const isToday = day === new Intl.DateTimeFormat('en-CA', { dateStyle: 'short' }).format(now);
  if (kind !== 'reminder' || !isToday || now.getHours() < 8 || now.getHours() === 23) {
    return '09:00';
  }
  return `${String(now.getHours() + 1).padStart(2, '0')}:00`;
}

function valuesFor(entry: CalendarEntry | null, day: string): CalendarEntryValues {
  if (!entry) {
    return {
      title: '',
      kind: 'event',
      allDay: true,
      startsOn: day,
      endsOn: day,
      startTime: '09:00',
      endTime: '10:00',
      repeats: 'none',
      repeatsUntil: '',
      location: '',
      note: '',
      audience: 'me',
      userIds: [],
      roleIds: [],
    };
  }
  return {
    id: entry.id,
    title: entry.title,
    kind: entry.kind,
    allDay: entry.allDay,
    startsOn: entry.startsOn,
    endsOn: entry.endsOn,
    startTime: entry.startTime ?? (isMoment(entry.kind) ? '' : '09:00'),
    endTime: entry.endTime ?? '10:00',
    repeats: entry.repeats,
    repeatsUntil: entry.repeatsUntil ?? '',
    location: entry.location ?? '',
    note: entry.note ?? '',
    audience: entry.audience,
    userIds: entry.userIds,
    roleIds: entry.roleIds,
  };
}

function PickList({
  legend,
  options,
  chosen,
  onChange,
  error,
  searchable = false,
}: {
  legend: string;
  options: { id: string; name: string }[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  error?: string;
  searchable?: boolean;
}) {
  const [search, setSearch] = useState('');
  const shown = options.filter((option) =>
    option.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      {searchable && options.length > 8 && (
        <Input
          type="search"
          aria-label="Find a person"
          placeholder="Find a person"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      <div className="flex max-h-44 flex-col overflow-y-auto rounded-md border p-1">
        {shown.length === 0 && (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">
            {options.length === 0
              ? 'Nobody else in the business can open the calendar yet.'
              : 'No one matches.'}
          </p>
        )}
        {shown.map((option) => (
          <label
            key={option.id}
            className="flex cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm hover:bg-muted"
          >
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-primary"
              checked={chosen.includes(option.id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...chosen, option.id]
                    : chosen.filter((id) => id !== option.id),
                )
              }
            />
            <span className="min-w-0 truncate">{option.name}</span>
          </label>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Adds a date, or changes one. Mounted afresh each time it opens, so it never shows old values. */
export function EntryForm({
  entry,
  day,
  share,
  canManage,
  onClose,
  onSaved,
}: {
  entry: CalendarEntry | null;
  /** The day a new date starts on. */
  day: string;
  share: ShareOptions;
  canManage: boolean;
  onClose: () => void;
  onSaved: (startsOn: string) => void;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    control,
    formState: { errors, isSubmitting },
  } = useForm<CalendarEntryValues, unknown, CalendarEntryValues>({
    // Submits what was typed; the Server Action parses it with the same schema.
    resolver: zodResolver(calendarEntrySchema, undefined, { raw: true }),
    defaultValues: valuesFor(entry, day),
  });
  const [chosenKind, allDay, repeats, audience, userIds, roleIds] = useWatch({
    control,
    name: ['kind', 'allDay', 'repeats', 'audience', 'userIds', 'roleIds'],
  });

  const moment = isMoment(chosenKind);

  // A date someone else shared stays shared, and only a manager shares beyond chosen people.
  const isMine = !entry || entry.isMine;
  const audiences: Audience[] = [
    ...(isMine ? (['me', 'people'] as const) : []),
    ...(canManage ? (['roles', 'everyone'] as const) : []),
  ];

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await saveCalendarEntryAction({
      ...values,
      startTime: values.allDay && !isMoment(values.kind) ? null : values.startTime,
      endTime: values.allDay ? null : values.endTime,
      userIds: values.audience === 'people' ? values.userIds : [],
      roleIds: values.audience === 'roles' ? values.roleIds : [],
    });
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof CalendarEntryValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    onSaved(values.startsOn);
    router.refresh();
  });

  const input = (name: keyof CalendarEntryValues) => ({
    ...fieldA11y(name, errors[name]?.message),
    ...register(name),
  });
  const kind = register('kind', {
    onChange: () => {
      const now = getValues('kind');
      // A note needs no time unless one is given; everything else starts from a sensible one.
      if (!entry) setValue('startTime', firstTime(now, getValues('startsOn')));
      else if (!isMoment(now) && !getValues('startTime')) setValue('startTime', '09:00');
      if (!isMoment(now) && (getValues('endTime') ?? '') <= (getValues('startTime') ?? '')) {
        setValue('endTime', '10:00');
      }
      // A birthday comes round every year, so a new one starts that way.
      if (!entry && now === 'birthday') {
        setValue('repeats', 'yearly');
        setValue('allDay', true);
      }
    },
  });
  const startsOn = register('startsOn', {
    onChange: () => {
      const start = getValues('startsOn');
      if (start && getValues('endsOn') < start) setValue('endsOn', start);
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{entry ? 'Change this date' : 'Add a date'}</DialogTitle>
          <DialogDescription>
            {entry && entry.repeats !== 'none'
              ? 'It repeats, so this changes every time it comes round.'
              : 'Choose what it is, then give it a title and a time if it has one.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">What is it?</legend>
            <div className="flex flex-wrap gap-1.5">
              {ENTRY_KINDS.map((value) => (
                <label key={value} className="choice-chip px-3 py-1 text-sm">
                  <input type="radio" value={value} className="sr-only" {...kind} />
                  {ENTRY_KIND_LABELS[value]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field name="title" label="Title" required error={errors.title?.message}>
            <Input {...input('title')} autoComplete="off" />
          </Field>
          {!moment && (
            <label className="flex w-fit cursor-pointer items-center gap-2.5 text-sm">
              <input type="checkbox" className="size-4 accent-primary" {...register('allDay')} />
              All day
            </label>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              name="startsOn"
              label={moment ? 'Day' : 'First day'}
              required
              error={errors.startsOn?.message}
            >
              <Input
                type="date"
                {...fieldA11y('startsOn', errors.startsOn?.message)}
                {...startsOn}
              />
            </Field>
            {moment ? (
              <Field
                name="startTime"
                label="Time (optional)"
                hint={
                  chosenKind === 'reminder'
                    ? 'You are reminded then, or at 8:00 am when there is no time.'
                    : undefined
                }
                error={errors.startTime?.message}
              >
                <Input type="time" {...input('startTime')} />
              </Field>
            ) : (
              <Field name="endsOn" label="Last day" required error={errors.endsOn?.message}>
                <Input type="date" {...input('endsOn')} />
              </Field>
            )}
            {!moment && !allDay && (
              <>
                <Field
                  name="startTime"
                  label="Starts at"
                  required
                  error={errors.startTime?.message}
                >
                  <Input type="time" {...input('startTime')} />
                </Field>
                <Field name="endTime" label="Finishes at" required error={errors.endTime?.message}>
                  <Input type="time" {...input('endTime')} />
                </Field>
              </>
            )}
            <Field name="repeats" label="Repeats" error={errors.repeats?.message}>
              <NativeSelect {...input('repeats')}>
                {REPEATS.map((value) => (
                  <option key={value} value={value}>
                    {REPEAT_LABELS[value]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {repeats !== 'none' && (
              <Field
                name="repeatsUntil"
                label="Stops repeating after"
                hint="Leave empty to keep going."
                error={errors.repeatsUntil?.message}
              >
                <Input type="date" {...input('repeatsUntil')} />
              </Field>
            )}
          </div>
          {!moment && (
            <Field name="location" label="Place (optional)" error={errors.location?.message}>
              <Input {...input('location')} />
            </Field>
          )}
          <Field name="note" label="Details (optional)" error={errors.note?.message}>
            <Textarea rows={2} {...input('note')} />
          </Field>
          <Field
            name="audience"
            label="Who can see it"
            hint={
              chosenKind === 'reminder' && audience !== 'me'
                ? `${AUDIENCE_HINTS[audience]} Everyone it is shared with is reminded.`
                : AUDIENCE_HINTS[audience]
            }
            error={errors.audience?.message}
          >
            <NativeSelect {...input('audience')}>
              {/* Shown until something else is chosen, when the role that shared it has changed. */}
              {!audiences.includes(audience) && (
                <option value={audience} disabled>
                  {AUDIENCE_LABELS[audience]}
                </option>
              )}
              {audiences.map((value) => (
                <option key={value} value={value}>
                  {AUDIENCE_LABELS[value]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {audience === 'people' && (
            <PickList
              legend="People"
              options={share.people}
              chosen={userIds}
              onChange={(ids) => setValue('userIds', ids, { shouldValidate: true })}
              error={errors.userIds?.message}
              searchable
            />
          )}
          {audience === 'roles' && (
            <PickList
              legend="Roles"
              options={share.roles}
              chosen={roleIds}
              onChange={(ids) => setValue('roleIds', ids, { shouldValidate: true })}
              error={errors.roleIds?.message}
            />
          )}
          <ErrorNote error={formError} onDismiss={() => setFormError(null)} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : entry ? 'Save changes' : 'Add to calendar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
