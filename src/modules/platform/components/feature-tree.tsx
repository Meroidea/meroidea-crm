'use client';

import { ChevronDown, Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import {
  ALWAYS_INCLUDED,
  FEATURE_KEYS,
  FEATURES,
  MODULES,
  featureLabel,
  withoutDependents,
  withPrerequisites,
  type FeatureKey,
} from '@/lib/features';
import { cn } from '@/lib/utils';

const listWords = (keys: readonly FeatureKey[]) => keys.map(featureLabel).join(', ');

/** What a change did besides the box that was ticked, so nothing switches silently. */
function sideEffects(
  before: readonly FeatureKey[],
  after: readonly FeatureKey[],
  asked: FeatureKey[],
) {
  const on = after.filter((key) => !before.includes(key) && !asked.includes(key));
  const off = before.filter((key) => !after.includes(key) && !asked.includes(key));
  const parts = [];
  if (on.length) parts.push(`Also switched on, because it is needed: ${listWords(on)}.`);
  if (off.length)
    parts.push(`Also switched off, because it needs what you removed: ${listWords(off)}.`);
  return parts.join(' ') || null;
}

function TriStateBox({
  checked,
  mixed,
  onChange,
  label,
}: {
  checked: boolean;
  mixed: boolean;
  onChange: () => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      aria-checked={mixed ? 'mixed' : checked}
      className="size-4 shrink-0 accent-primary"
    />
  );
}

/**
 * The platform console's switches (ADR-118): the sidebar's modules, each opening to its
 * sub-modules. Ticking a sub-module also ticks what it needs; unticking one also unticks what
 * needs it, and the note under the list says which.
 */
export function FeatureTree({
  value,
  onChange,
}: {
  value: FeatureKey[];
  onChange: (next: FeatureKey[]) => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  // Every module starts open, so the whole catalogue can be read at a glance when onboarding.
  const [open, setOpen] = useState<Set<string>>(() => new Set(MODULES.map((module) => module.key)));

  const apply = (next: FeatureKey[], asked: FeatureKey[]) => {
    setNote(sideEffects(value, next, asked));
    onChange(next);
  };

  const toggleFeature = (key: FeatureKey) =>
    value.includes(key)
      ? apply(withoutDependents(value, key), [key])
      : apply(withPrerequisites([...value, key]), [key]);

  const toggleModule = (keys: FeatureKey[]) => {
    const allOn = keys.every((key) => value.includes(key));
    if (allOn) {
      apply(
        keys.reduce<FeatureKey[]>((left, key) => withoutDependents(left, key), value),
        keys,
      );
    } else {
      apply(withPrerequisites([...value, ...keys]), keys);
    }
  };

  const toggleOpen = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm">
        <Lock aria-hidden className="size-4 text-muted-foreground" />
        <span className="text-muted-foreground">Always included:</span>
        {ALWAYS_INCLUDED.map((name) => (
          <span key={name} className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">
            {name}
          </span>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {value.length} of {FEATURES.length} sub-modules switched on
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setNote(null);
              onChange([...FEATURE_KEYS]);
            }}
          >
            All on
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setNote(null);
              onChange([]);
            }}
          >
            All off
          </Button>
        </div>
      </div>

      {note && (
        <Notice tone="info" role="status" onDismiss={() => setNote(null)}>
          {note}
        </Notice>
      )}

      <ul className="flex flex-col gap-2">
        {MODULES.map((module) => {
          const keys = module.features.map((feature) => feature.key as FeatureKey);
          const count = keys.filter((key) => value.includes(key)).length;
          const expanded = open.has(module.key);
          const panelId = `module-${module.key}`;
          return (
            <li
              key={module.key}
              className={cn('rounded-lg border', count > 0 && 'border-primary/40 bg-accent/40')}
            >
              <div className="flex items-center gap-3 px-3 py-2.5">
                <TriStateBox
                  checked={count === keys.length}
                  mixed={count > 0 && count < keys.length}
                  onChange={() => toggleModule(keys)}
                  label={`${module.label}: every sub-module`}
                />
                <button
                  type="button"
                  onClick={() => toggleOpen(module.key)}
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                >
                  <span className="truncate text-sm font-semibold">{module.label}</span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    {count} of {keys.length}
                    <ChevronDown
                      aria-hidden
                      className={cn('size-4 transition-transform', expanded && 'rotate-180')}
                    />
                  </span>
                </button>
              </div>
              {expanded && (
                <ul id={panelId} className="grid gap-1.5 border-t px-3 py-2.5 sm:grid-cols-2">
                  {module.features.map((feature) => {
                    const key = feature.key as FeatureKey;
                    const on = value.includes(key);
                    const needs: readonly FeatureKey[] =
                      'requires' in feature ? feature.requires : [];
                    return (
                      <li key={key}>
                        <label
                          className={cn(
                            'flex h-full cursor-pointer items-start gap-2.5 rounded-md border bg-card px-3 py-2 transition-colors',
                            on ? 'border-primary' : 'hover:bg-muted',
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => toggleFeature(key)}
                            className="mt-0.5 size-4 shrink-0 accent-primary"
                          />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium">{feature.label}</span>
                            <span className="block text-xs text-muted-foreground">
                              {feature.description}
                            </span>
                            {needs.length > 0 && (
                              <span className="mt-1 block text-xs text-muted-foreground">
                                Needs {listWords(needs)}
                              </span>
                            )}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
