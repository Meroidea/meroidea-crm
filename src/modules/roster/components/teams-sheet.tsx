'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition, type CSSProperties } from 'react';

import { Field, fieldA11y } from '@/components/forms/field';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { deleteTeamAction, saveTeamAction } from '@/modules/roster/actions';
import { teamCode } from '@/modules/roster/hours';
import { freeTeamColors, TEAM_COLORS, type TeamColor } from '@/modules/roster/rules';
import type { RosterPerson, RosterTeam } from '@/modules/roster/types';

const COLOR_NAME: Record<TeamColor, string> = {
  'roster-blue': 'Blue',
  'roster-orange': 'Orange',
  'roster-green': 'Green',
  'roster-pink': 'Pink',
  'roster-yellow': 'Yellow',
  'roster-purple': 'Purple',
  'roster-teal': 'Teal',
  'roster-red': 'Red',
  'roster-navy': 'Navy',
  'roster-lime': 'Lime',
  'roster-brown': 'Brown',
  'roster-sky': 'Sky',
  'roster-plum': 'Plum',
  'roster-coral': 'Coral',
  'roster-olive': 'Olive',
  'roster-lavender': 'Lavender',
};

type Draft = { id?: string; name: string; color: TeamColor; memberIds: string[] };

const blank = (teams: RosterTeam[]): Draft => ({
  name: '',
  color: freeTeamColors(teams.map((team) => team.color))[0] ?? 'roster-blue',
  memberIds: [],
});

/** The teams people are rostered into, and who belongs to each. */
export function TeamsSheet({
  teams,
  people,
  onClose,
}: {
  teams: RosterTeam[];
  people: RosterPerson[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(teams.length === 0 ? blank(teams) : null);
  const [error, setError] = useState<{ message: string; name?: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const others = teams.filter((team) => team.id !== draft?.id);
  const free = freeTeamColors(others.map((team) => team.color));

  const finish = (result: {
    ok: boolean;
    error?: { message: string; fieldErrors?: Record<string, string[]> };
  }) => {
    if (!result.ok) {
      setError({
        message:
          result.error?.message ?? 'That didn’t go through. Check your connection, then try again.',
        name: result.error?.fieldErrors?.name?.[0],
      });
      return;
    }
    setError(null);
    setDraft(null);
    router.refresh();
  };
  const save = () =>
    startTransition(async () => {
      if (draft) finish(await saveTeamAction(draft));
    });
  const remove = () =>
    startTransition(async () => {
      if (draft?.id) finish(await deleteTeamAction({ id: draft.id }));
    });

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>
            {draft ? (draft.id ? 'Edit position' : 'New position') : 'Positions'}
          </SheetTitle>
          <SheetDescription>
            A position is a role or area people are rostered into, each with its own colour. Someone
            can only be given a shift in a position they hold.
          </SheetDescription>
        </SheetHeader>

        {draft ? (
          <>
            <div className="flex flex-col gap-5 px-4">
              <Field name="team-name" label="Name" error={error?.name} required>
                <Input
                  maxLength={40}
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  {...fieldA11y('team-name', error?.name)}
                />
              </Field>

              <fieldset>
                <legend className="text-sm font-medium">Colour</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {TEAM_COLORS.map((color) => {
                    const owner = free.includes(color)
                      ? undefined
                      : others.find((team) => team.color === color);
                    return (
                      <label
                        key={color}
                        title={owner && `Used by ${owner.name}`}
                        style={{ '--tone': `var(--${color})` } as CSSProperties}
                        className={cn(
                          'choice-chip gap-2 px-2.5 py-1.5 text-sm',
                          owner && 'cursor-not-allowed opacity-45',
                        )}
                      >
                        <input
                          type="radio"
                          name="team-color"
                          className="sr-only"
                          disabled={Boolean(owner)}
                          checked={draft.color === color}
                          onChange={() => setDraft({ ...draft, color })}
                        />
                        <span aria-hidden className="size-3.5 rounded-sm bg-[var(--tone)]" />
                        {COLOR_NAME[color]}
                        {owner && <span className="sr-only">, used by {owner.name}</span>}
                      </label>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {others.length < TEAM_COLORS.length
                    ? 'Each position has its own colour. Faded ones are already in use.'
                    : 'Every colour is in use, so this position shares one.'}
                </p>
              </fieldset>

              <fieldset>
                <legend className="text-sm font-medium">
                  People in this position ({draft.memberIds.length})
                </legend>
                <ul className="mt-2 max-h-72 divide-y overflow-y-auto rounded-lg border">
                  {people.map((person) => {
                    const on = draft.memberIds.includes(person.userId);
                    return (
                      <li key={person.userId}>
                        <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={on}
                            onChange={() =>
                              setDraft({
                                ...draft,
                                memberIds: on
                                  ? draft.memberIds.filter((userId) => userId !== person.userId)
                                  : [...draft.memberIds, person.userId],
                              })
                            }
                          />
                          <span className="truncate" data-sensitive>
                            {person.fullName}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>

              {error && (
                <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
                  {error.message}
                </Notice>
              )}
            </div>
            <SheetFooter className="flex-row items-center">
              {draft.id && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive-text"
                  disabled={isPending}
                  onClick={remove}
                >
                  <Trash2 aria-hidden /> Delete
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="ml-auto"
                onClick={() => (teams.length === 0 ? onClose() : setDraft(null))}
              >
                {teams.length === 0 ? 'Close' : 'Back'}
              </Button>
              <ActionButton
                type="button"
                disabled={isPending}
                reason={!draft.name.trim() && 'Enter a position name first'}
                onClick={save}
              >
                Save position
              </ActionButton>
            </SheetFooter>
          </>
        ) : (
          <div className="flex flex-col gap-3 px-4 pb-4">
            <ul className="divide-y rounded-lg border">
              {teams.map((team) => (
                <li key={team.id}>
                  <button
                    type="button"
                    style={{ '--tone': `var(--${team.color})` } as CSSProperties}
                    onClick={() => {
                      setError(null);
                      setDraft({
                        id: team.id,
                        name: team.name,
                        color: team.color,
                        memberIds: team.memberIds,
                      });
                    }}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
                  >
                    <span
                      aria-hidden
                      className="flex size-8 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--tone)_55%,var(--card))] text-[11px] font-semibold"
                    >
                      {teamCode(team.name)}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-medium">{team.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {team.memberIds.length} {team.memberIds.length === 1 ? 'person' : 'people'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => {
                setError(null);
                setDraft(blank(teams));
              }}
            >
              <Plus aria-hidden /> New position
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
