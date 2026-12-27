'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';

import { adjustLeaveAction, saveLeaveSettingsAction } from '../actions';
import { LEAVE_STATES, LONG_SERVICE_RULES } from '../leave';

/** How the business accrues leave (ADR-098). */
export function LeaveSettingsForm({
  defaults,
}: {
  defaults: {
    annualLeaveWeeks: number;
    longServiceState: string | null;
    leaveLoadingPercent: string;
  };
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [weeks, setWeeks] = useState(String(defaults.annualLeaveWeeks));
  const [state, setState] = useState(defaults.longServiceState ?? '');
  const [loading, setLoading] = useState(defaults.leaveLoadingPercent);
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="grid gap-4 sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () =>
            saveLeaveSettingsAction({
              annualLeaveWeeks: Number(weeks),
              longServiceState: state as 'NSW',
              leaveLoadingPercent: loading,
            }),
          () => setSaved(true),
        );
      }}
    >
      <Field
        name="leave-weeks"
        label="Annual leave a year"
        hint="4 weeks under the NES; 5 for shift workers where the award says"
      >
        <NativeSelect
          id="leave-weeks"
          value={weeks}
          onChange={(event) => setWeeks(event.target.value)}
        >
          <option value="4">4 weeks</option>
          <option value="5">5 weeks</option>
          <option value="6">6 weeks</option>
        </NativeSelect>
      </Field>
      <Field
        name="leave-state"
        label="Long service leave under"
        hint={state ? LONG_SERVICE_RULES[state as 'NSW'].act : 'Where the work is done'}
      >
        <NativeSelect
          id="leave-state"
          value={state}
          onChange={(event) => setState(event.target.value)}
        >
          <option value="">Not accrued</option>
          {LEAVE_STATES.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        name="leave-loading"
        label="Annual leave loading %"
        hint="17.5 under most awards; 0 where none applies"
      >
        <Input
          id="leave-loading"
          inputMode="decimal"
          value={loading}
          onChange={(event) => setLoading(event.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-2 sm:col-span-3">
        <ErrorNote error={error} onDismiss={() => setError(null)} />
        {saved && !error && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
            Saved. It applies to payslips released from now on.
          </Notice>
        )}
        <FormActions>
          <Button type="submit" variant="outline" disabled={isPending}>
            Save leave settings
          </Button>
        </FormActions>
      </div>
    </form>
  );
}

/** An opening balance or a correction, with the reason for it. */
export function AdjustLeaveForm({
  people,
  today,
}: {
  people: { id: string; name: string }[];
  today: string;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [employeeId, setEmployeeId] = useState(people[0]?.id ?? '');
  const [leaveKind, setLeaveKind] = useState('annual');
  const [reason, setReason] = useState('opening');
  const [hours, setHours] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(today);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        run(
          () =>
            adjustLeaveAction({
              employeeId,
              leaveKind: leaveKind as 'annual',
              reason: reason as 'opening',
              hours,
              effectiveDate,
              note,
            }),
          () => {
            setSaved(true);
            setHours('');
            setNote('');
          },
        );
      }}
    >
      <Field name="adjust-person" label="Person">
        <NativeSelect
          id="adjust-person"
          value={employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
        >
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field name="adjust-kind" label="Leave">
        <NativeSelect
          id="adjust-kind"
          value={leaveKind}
          onChange={(event) => setLeaveKind(event.target.value)}
        >
          <option value="annual">Annual leave</option>
          <option value="personal">Personal leave</option>
          <option value="long_service">Long service leave</option>
        </NativeSelect>
      </Field>
      <Field name="adjust-reason" label="What it is">
        <NativeSelect
          id="adjust-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        >
          <option value="opening">Opening balance</option>
          <option value="adjusted">Correction</option>
        </NativeSelect>
      </Field>
      <Field name="adjust-hours" label="Hours" hint="Negative to take some off">
        <Input
          id="adjust-hours"
          inputMode="decimal"
          value={hours}
          onChange={(event) => setHours(event.target.value)}
        />
      </Field>
      <Field name="adjust-date" label="As at">
        <Input
          id="adjust-date"
          type="date"
          value={effectiveDate}
          onChange={(event) => setEffectiveDate(event.target.value)}
        />
      </Field>
      <Field name="adjust-note" label="Why">
        <Input
          id="adjust-note"
          maxLength={300}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-2 sm:col-span-3">
        <ErrorNote error={error} onDismiss={() => setError(null)} />
        {saved && !error && (
          <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
            Recorded.
          </Notice>
        )}
        <FormActions>
          <ActionButton
            type="submit"
            variant="outline"
            disabled={isPending}
            reason={people.length === 0 && 'Add a staff member first'}
          >
            Record
          </ActionButton>
        </FormActions>
      </div>
    </form>
  );
}
