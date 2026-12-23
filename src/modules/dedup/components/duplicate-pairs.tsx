'use client';

import { Check, GitMerge, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { mergeContactsAction } from '@/modules/contacts/actions';
import { dismissDuplicateAction } from '@/modules/dedup/actions';
import type { MatchReason } from '@/modules/dedup/types';
import { mergeOrganizationsAction } from '@/modules/organizations/actions';
import { cn } from '@/lib/utils';

export type PairSide = {
  id: string;
  title: string;
  href: string;
  lines: string[];
  added: string;
  /** Older records are kept by default: they usually carry the longer history. */
  older: boolean;
};

export type ReviewPair = { key: string; reasons: MatchReason[]; sides: [PairSide, PairSide] };

const REASON: Record<MatchReason, string> = {
  email: 'Same email',
  phone: 'Same phone',
  domain: 'Same website',
  name: 'Similar name',
};

const MOVES = {
  contact:
    'Details it is missing are taken from the other; nothing it already has is overwritten. Timeline, tasks, opportunities, organizations, inbox conversations, documents and quotes move across, and the other record is deleted.',
  organization:
    'Details it is missing are taken from the other; nothing it already has is overwritten. Its people, opportunities, items, tickets, timeline and partner record move across, and the other organization is deleted.',
} as const;

export function DuplicatePairs({
  kind,
  pairs,
}: {
  kind: 'contact' | 'organization';
  pairs: ReviewPair[];
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [keepByPair, setKeepByPair] = useState<Record<string, string>>({});
  const [merging, setMerging] = useState<{ keep: PairSide; drop: PairSide } | null>(null);

  const keepOf = (pair: ReviewPair) =>
    keepByPair[pair.key] ?? (pair.sides.find((side) => side.older) ?? pair.sides[0]).id;

  return (
    <div className="flex flex-col gap-3">
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {pairs.map((pair) => {
        const keepId = keepOf(pair);
        const keep = pair.sides.find((side) => side.id === keepId) ?? pair.sides[0];
        const drop = pair.sides.find((side) => side.id !== keep.id) ?? pair.sides[1];
        return (
          <Card key={pair.key} className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center gap-1.5">
              {pair.reasons.map((reason) => (
                <Badge key={reason} variant="secondary">
                  {REASON[reason]}
                </Badge>
              ))}
            </div>
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">Which record to keep</legend>
              {pair.sides.map((side) => {
                const kept = side.id === keep.id;
                return (
                  <label
                    key={side.id}
                    className={cn(
                      'flex min-w-0 cursor-pointer gap-3 rounded-md border p-3',
                      kept ? 'border-primary bg-primary/5' : 'border-border',
                    )}
                  >
                    <input
                      type="radio"
                      name={`keep-${pair.key}`}
                      className="mt-1 accent-primary"
                      checked={kept}
                      onChange={() => setKeepByPair((now) => ({ ...now, [pair.key]: side.id }))}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <Link
                        href={side.href}
                        className="truncate text-sm font-medium hover:text-primary"
                      >
                        {side.title}
                      </Link>
                      {side.lines.map((line) => (
                        <span key={line} className="truncate text-xs text-muted-foreground">
                          {line}
                        </span>
                      ))}
                      <span className="text-xs text-muted-foreground">Added {side.added}</span>
                      {kept && (
                        <span className="flex items-center gap-1 text-xs font-medium text-primary">
                          <Check aria-hidden className="size-3" /> Kept
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={isPending}
                onClick={() =>
                  run(() =>
                    dismissDuplicateAction({
                      kind,
                      firstId: pair.sides[0].id,
                      secondId: pair.sides[1].id,
                    }),
                  )
                }
              >
                <X aria-hidden /> Not the same
              </Button>
              <Button size="sm" disabled={isPending} onClick={() => setMerging({ keep, drop })}>
                <GitMerge aria-hidden /> Merge
              </Button>
            </div>
          </Card>
        );
      })}
      <AlertDialog open={merging !== null} onOpenChange={(open) => !open && setMerging(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Merge {merging?.drop.title} into {merging?.keep.title}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {merging?.keep.title} is kept. {MOVES[kind]} This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              disabled={isPending}
              onClick={() => {
                if (!merging) return;
                const input = { keepId: merging.keep.id, dropId: merging.drop.id };
                run(
                  () =>
                    kind === 'contact'
                      ? mergeContactsAction(input)
                      : mergeOrganizationsAction(input),
                  () => setMerging(null),
                );
              }}
            >
              {isPending ? 'Merging…' : 'Merge'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
