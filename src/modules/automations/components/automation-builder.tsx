'use client';

import { ArrowUp, Check, PencilLine, RotateCcw, Sparkles, Workflow } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';

import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { MeroOrb } from '@/components/motion/mero-orb';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { buildAutomationWithMeroAIAction } from '@/modules/ai/actions';

import { saveAutomationAction } from '../actions';
import type { Recipe } from '../recipes';
import type { AutomationDraft } from '../schemas';
import type { AutomationEditorOptions } from '../types';
import { AutomationFlow } from './automation-flow';
import { AutomationSheet } from './automation-sheet';

type Turn = { role: 'person' | 'meroai'; text: string; shown: string };

/**
 * “What would you like taken off your hands?” (ADR-148): say it in everyday words and MeroAI turns
 * it into a flow, or start from a ready-made one. Nothing is saved until it is turned on here.
 */
export function AutomationBuilder({
  options,
  recipes,
  meroAI,
}: {
  options: AutomationEditorOptions;
  recipes: Recipe[];
  /** MeroAI is on for this person and set up; without it the ready-made ones still work. */
  meroAI: boolean;
}) {
  const router = useRouter();
  const [prompt, setPrompt] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [choices, setChoices] = useState<string[]>([]);
  const [draft, setDraft] = useState<AutomationDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turnedOn, setTurnedOn] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [building, startBuilding] = useTransition();
  const saving = useActionRunner();
  const result = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const started = turns.length > 0 || draft !== null;

  // Bring the answer into view: on a phone it lands below the keyboard.
  useEffect(() => {
    if (!started) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    result.current?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  }, [started, turns.length, draft]);

  const ask = (words: string) => {
    const text = words.trim();
    if (!text || building) return;
    setError(null);
    setTurnedOn(null);
    const next: Turn[] = [...turns, { role: 'person', text, shown: text }];
    setTurns(next);
    setChoices([]);
    setPrompt('');
    startBuilding(async () => {
      // A ready-made one being changed by words: MeroAI has to know what it starts from.
      const context =
        draft && turns.length === 0
          ? [
              { role: 'person' as const, text: 'Show me this ready-made automation.' },
              { role: 'meroai' as const, text: JSON.stringify(withoutIds(draft)) },
            ]
          : [];
      const answer = await buildAutomationWithMeroAIAction({
        turns: [...context, ...next.map(({ role, text: said }) => ({ role, text: said }))],
      });
      if (!answer.ok) {
        // Give the words back, so nothing has to be typed twice.
        setTurns(turns);
        setPrompt(text);
        setError(Object.values(answer.error.fieldErrors ?? {})[0]?.[0] ?? answer.error.message);
        return;
      }
      setTurns([...next, { role: 'meroai', text: answer.data.memory, shown: answer.data.message }]);
      setChoices(answer.data.choices);
      if (answer.data.draft) setDraft(answer.data.draft);
    });
  };

  const reset = () => {
    setTurns([]);
    setChoices([]);
    setDraft(null);
    setError(null);
    setPrompt('');
    saving.setError(null);
  };

  const finish = (name: string) => {
    reset();
    setEditing(false);
    setTurnedOn(name);
    router.refresh();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    ask(prompt);
  };

  return (
    <section
      aria-labelledby="automation-builder-title"
      className="automation-hero flex flex-col gap-5 rounded-2xl border p-4 sm:p-6"
    >
      <div className="flex items-start gap-3">
        {meroAI ? (
          <span className="-mx-3 mt-0.5 shrink-0">
            <MeroOrb size={36} state={building ? 'thinking' : 'idle'} />
          </span>
        ) : (
          <span className="automation-node mt-0.5 bg-primary text-primary-foreground">
            <Workflow aria-hidden className="size-4" />
          </span>
        )}
        <div className="min-w-0">
          <h2 id="automation-builder-title" className="font-heading text-lg font-semibold">
            What would you like taken off your hands?
          </h2>
          <p className="mt-0.5 max-w-prose text-sm text-pretty text-muted-foreground">
            {meroAI
              ? 'Say it as you would to a new team member. Meroidea builds the steps and shows you before anything is switched on.'
              : 'Pick one to see exactly what it does before you switch it on.'}
          </p>
        </div>
      </div>

      {turnedOn && (
        <Notice tone="success" role="status" onDismiss={() => setTurnedOn(null)}>
          “{turnedOn}” is on. You can change it or switch it off below at any time.
        </Notice>
      )}

      {(turns.length > 0 || draft) && (
        <div ref={result} className="flex scroll-my-24 flex-col gap-4">
          {turns.length > 0 && (
            <ol aria-label="Your conversation" aria-live="polite" className="flex flex-col gap-2">
              {turns.map((turn, index) => (
                <li
                  key={index}
                  className={
                    turn.role === 'person'
                      ? 'ml-8 w-fit max-w-prose self-end rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm break-words text-primary-foreground'
                      : 'mr-8 w-fit max-w-prose rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2 text-sm break-words whitespace-pre-line'
                  }
                >
                  <span className="sr-only">{turn.role === 'person' ? 'You: ' : 'MeroAI: '}</span>
                  {turn.shown}
                </li>
              ))}
              {building && (
                <li className="text-sm text-muted-foreground">Working out the steps…</li>
              )}
            </ol>
          )}
          {choices.length > 0 && !building && (
            <div className="flex flex-wrap gap-2">
              {choices.map((choice) => (
                <Button
                  key={choice}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => ask(choice)}
                >
                  {choice}
                </Button>
              ))}
            </div>
          )}
          {draft && (
            <div
              className="flex flex-col gap-4 rounded-2xl border bg-card p-4 shadow-raised sm:p-5"
              aria-busy={building}
            >
              <h3 className="font-heading text-base font-semibold">{draft.name}</h3>
              <AutomationFlow {...draft} options={options} full />
              <ErrorNote error={saving.error} onDismiss={() => saving.setError(null)} />
              <div className="flex flex-wrap items-center gap-2 border-t pt-4">
                <Button
                  type="button"
                  disabled={saving.isPending || building}
                  onClick={() =>
                    saving.run(
                      () => saveAutomationAction({ ...draft, isActive: true }),
                      () => finish(draft.name),
                    )
                  }
                >
                  <Check aria-hidden /> {saving.isPending ? 'Turning on…' : 'Turn it on'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={building}
                  onClick={() => setEditing(true)}
                >
                  <PencilLine aria-hidden /> Edit by hand
                </Button>
                <Button type="button" variant="ghost" disabled={building} onClick={reset}>
                  <RotateCcw aria-hidden /> Start again
                </Button>
              </div>
            </div>
          )}
          {!draft && !building && (
            <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={reset}>
              <RotateCcw aria-hidden /> Start again
            </Button>
          )}
        </div>
      )}

      {meroAI && (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label htmlFor="automation-words" className="text-sm font-medium">
            {draft
              ? 'Want something different?'
              : turns.length > 0
                ? 'Your answer'
                : 'Tell Meroidea what you want done'}
          </label>
          <div className="relative">
            <Textarea
              id="automation-words"
              ref={box}
              value={prompt}
              rows={draft || turns.length > 0 ? 2 : 3}
              maxLength={1000}
              className="resize-none bg-card pr-14 text-base sm:text-sm"
              placeholder={
                draft
                  ? 'e.g. Wait five days instead, and tell Sam as well'
                  : 'e.g. When someone hasn’t paid three days after the due date, send them a polite reminder'
              }
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  ask(prompt);
                }
              }}
            />
            <ActionButton
              type="submit"
              size="icon"
              className="absolute right-2 bottom-2 rounded-full"
              aria-label={draft ? 'Change it' : 'Build it'}
              disabled={building}
              reason={!prompt.trim() && 'Write what you would like to happen first'}
            >
              <ArrowUp aria-hidden />
            </ActionButton>
          </div>
          <ErrorNote error={error} onDismiss={() => setError(null)} />
        </form>
      )}

      {!started && recipes.length > 0 && (
        <div className="flex flex-col gap-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Sparkles aria-hidden className="size-4 text-primary" />
            {meroAI ? 'Or start with one of these' : 'Ready to use'}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {recipes.map((recipe) => (
              <li key={recipe.key} className="flex">
                <button
                  type="button"
                  className="automation-recipe flex w-full flex-col gap-1 rounded-xl border bg-card p-3.5 text-left"
                  onClick={() => {
                    setTurnedOn(null);
                    setDraft(recipe.draft);
                  }}
                >
                  <span className="text-sm font-medium">{recipe.title}</span>
                  <span className="text-xs text-pretty text-muted-foreground">{recipe.saves}</span>
                </button>
              </li>
            ))}
          </ul>
          {!meroAI && (
            <p className="text-xs text-pretty text-muted-foreground">
              With MeroAI switched on for your business, you can also describe what you want in your
              own words.
            </p>
          )}
        </div>
      )}

      {editing && draft && (
        <AutomationSheet
          rule={{ ...draft, isActive: true }}
          options={options}
          onClose={() => setEditing(false)}
          onSaved={() => finish(draft.name)}
        />
      )}
    </section>
  );
}

/** The model works with names; ids would only confuse it, and need not leave. */
function withoutIds(draft: AutomationDraft): unknown {
  return JSON.parse(
    JSON.stringify(draft, (key, value: unknown) => (/Ids?$/.test(key) ? undefined : value)),
  );
}
