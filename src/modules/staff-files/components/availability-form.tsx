'use client';

import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { saveAvailabilityAction } from '@/modules/staff-files/actions';
import { WEEKDAYS } from '@/modules/staff-files/catalog';
import type { AvailabilityDay } from '@/modules/staff-files/schemas';

/** When the person can usually work, a line per weekday. */
export function AvailabilityForm({
  employeeId,
  days: saved,
}: {
  employeeId: string;
  days: AvailabilityDay[];
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [days, setDays] = useState(saved);
  const [done, setDone] = useState(false);
  const change = (weekday: number, next: Partial<AvailabilityDay>) => {
    setDone(false);
    setDays((all) => all.map((day) => (day.weekday === weekday ? { ...day, ...next } : day)));
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => saveAvailabilityAction({ employeeId, days }),
          () => setDone(true),
        );
      }}
    >
      <ul className="divide-y rounded-xl border">
        {days.map((day) => {
          const name = WEEKDAYS[day.weekday - 1];
          return (
            <li
              key={day.weekday}
              className="flex flex-col gap-2 px-4 py-2.5 sm:min-h-14 sm:flex-row sm:items-center"
            >
              <span className="w-28 text-sm font-medium">{name}</span>
              <NativeSelect
                aria-label={`${name} availability`}
                className="w-full sm:w-44"
                value={day.kind}
                onChange={(event) => {
                  const kind = event.target.value as AvailabilityDay['kind'];
                  change(day.weekday, {
                    kind,
                    from: kind === 'between' ? (day.from ?? '09:00') : null,
                    to: kind === 'between' ? (day.to ?? '17:00') : null,
                  });
                }}
              >
                <option value="unknown">Not recorded</option>
                <option value="any">Any time</option>
                <option value="between">Between times</option>
                <option value="none">Not available</option>
              </NativeSelect>
              {day.kind === 'between' && (
                <span className="flex items-center gap-2 text-sm">
                  <Input
                    type="time"
                    required
                    aria-label={`${name} from`}
                    className="w-32"
                    value={day.from ?? ''}
                    onChange={(event) => change(day.weekday, { from: event.target.value })}
                  />
                  to
                  <Input
                    type="time"
                    required
                    aria-label={`${name} to`}
                    className="w-32"
                    value={day.to ?? ''}
                    onChange={(event) => change(day.weekday, { to: event.target.value })}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {done && (
        <Notice tone="success" role="status" onDismiss={() => setDone(false)}>
          Availability saved.
        </Notice>
      )}
      <FormActions>
        <Button type="submit" disabled={isPending}>
          Save availability
        </Button>
      </FormActions>
    </form>
  );
}
