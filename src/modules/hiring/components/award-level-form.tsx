'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { ActionButton } from '@/components/ui/action-button';
import { Field, fieldA11y } from '@/components/forms/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/forms/native-select';
import { Notice } from '@/components/ui/notice';
import {
  confirmAwardLevelAction,
  listClassificationsAction,
  searchAwardsAction,
} from '@/modules/hiring/actions';
import type { AwardLevelChoice } from '@/modules/hiring/award-level-service';

/**
 * Asks which award level someone is on, when nothing on record settles it (ADR-140). Position and
 * age narrow it down, but the level turns on the work they do, so a person confirms it once.
 */
export function AwardLevelForm({
  employeeId,
  choice,
}: {
  employeeId: string;
  choice: AwardLevelChoice;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [awards, setAwards] = useState(choice.award ? [choice.award] : []);
  const [awardCode, setAwardCode] = useState(choice.award?.code ?? '');
  const [levels, setLevels] = useState(choice.levels);
  const [level, setLevel] = useState(choice.suggestedRef ?? '');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const chooseAward = (code: string) => {
    setAwardCode(code);
    setLevel('');
    setLevels([]);
    setError(null);
    if (!code) return;
    startTransition(async () => {
      const result = await listClassificationsAction({ awardCode: code });
      if (result.ok) setLevels(result.data);
      else setError(result.error.message);
    });
  };
  const search = () =>
    startTransition(async () => {
      setError(null);
      const result = await searchAwardsAction({ name: query });
      if (!result.ok) return setError(result.error.message);
      if (result.data.length === 0) return setError('No award matched. Try a shorter word.');
      setAwards(result.data);
      chooseAward(result.data.length === 1 ? result.data[0]!.code : '');
    });
  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const result = await confirmAwardLevelAction({
        employeeId,
        awardCode,
        classificationRef: level,
      });
      if (!result.ok) setError(result.error.message);
      else router.refresh();
    });

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-warning-border bg-card p-4">
      <div>
        <h3 className="font-medium">Confirm their award level</h3>
        <p className="text-sm text-muted-foreground">
          Their minimum rate, penalties and allowances come from it. After this, Meroidea keeps the
          rates up to date by itself.
          {choice.suggestedRef && ' We’ve picked the likely level: check it fits their work.'}
        </p>
      </div>
      <div className="flex items-end gap-2">
        <Field name="levelAwardSearch" label="Find another award" className="min-w-0 flex-1">
          <Input
            {...fieldA11y('levelAwardSearch')}
            value={query}
            placeholder="Part of the award’s name"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              if (query.trim().length >= 3) search();
            }}
          />
        </Field>
        <ActionButton
          type="button"
          variant="outline"
          disabled={isPending}
          reason={query.trim().length < 3 && 'Type at least 3 letters of the award'}
          onClick={search}
        >
          <Search aria-hidden /> Search
        </ActionButton>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="levelAward" label="Award">
          <NativeSelect
            {...fieldA11y('levelAward')}
            value={awardCode}
            onChange={(event) => chooseAward(event.target.value)}
          >
            <option value="">Choose an award</option>
            {awards.map((award) => (
              <option key={award.code} value={award.code}>
                {award.name} ({award.code})
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field name="levelChoice" label="Award level">
          <NativeSelect
            {...fieldA11y('levelChoice')}
            value={level}
            disabled={levels.length === 0}
            onChange={(event) => setLevel(event.target.value)}
          >
            <option value="">{awardCode && isPending ? 'Loading…' : 'Choose a level'}</option>
            {levels.map((item) => (
              <option key={item.ref} value={item.ref}>
                {item.label}
                {item.hourly &&
                  `, $${item.hourly} an hour${choice.casual ? ' before casual loading' : ''}`}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <ActionButton
        type="button"
        className="self-start"
        disabled={isPending}
        reason={!level && 'Choose the award level first'}
        onClick={confirm}
      >
        Confirm award level
      </ActionButton>
    </div>
  );
}
