'use client';

import { Plus, Trash2, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { deleteAutomationAction, setAutomationActiveAction } from '../actions';
import type { ActionType } from '../catalog';
import { ACTION_LABELS } from '../describe';
import type { AutomationEditorOptions, AutomationRow, RunStep } from '../types';
import { AutomationFlow } from './automation-flow';
import { AutomationSheet } from './automation-sheet';

export type AutomationListRow = Omit<AutomationRow, 'lastRun' | 'updatedAt'> & {
  lastRun: { status: string; at: string } | null;
};

export type AutomationRunListRow = {
  id: string;
  automationName: string;
  status: string;
  at: string;
  subjectHref: string | null;
  steps: RunStep[];
};

const STATUS_LABELS: Record<string, string> = {
  succeeded: 'Done',
  partial: 'Partly done',
  failed: 'Failed',
  skipped: 'Skipped',
  running: 'Running',
  waiting: 'Waiting',
  needs_approval: 'Needs your OK',
  done: 'Done',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={
        status === 'failed'
          ? 'destructive'
          : status === 'partial' || status === 'needs_approval'
            ? 'secondary'
            : 'outline'
      }
    >
      {STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

export function AutomationsEditor({
  rules,
  runs,
  options,
}: {
  rules: AutomationListRow[];
  runs: AutomationRunListRow[];
  options: AutomationEditorOptions;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [editing, setEditing] = useState<AutomationListRow | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  return (
    <div className={cn('flex flex-col gap-6', isPending && 'opacity-80')}>
      <section className="flex flex-col gap-3">
        {options.triggers.length === 0 && (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Your business has nothing switched on yet that an automation could watch.
          </p>
        )}
        {rules.length === 0 && options.triggers.length > 0 && (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No automations yet. Start with one above: you see exactly what it does before it is
            switched on.
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {rules.map((rule) => (
            <li key={rule.id} className="flex flex-col gap-3 rounded-xl border bg-card px-4 py-3">
              <div className="min-w-0 space-y-2">
                <p
                  className={cn(
                    'flex flex-wrap items-center gap-2 text-sm font-medium',
                    !rule.isActive && 'text-muted-foreground',
                  )}
                >
                  <Workflow aria-hidden className="size-4 text-primary" />
                  {rule.name}
                  {!rule.isActive && <Badge variant="outline">Off</Badge>}
                </p>
                <AutomationFlow
                  trigger={rule.trigger}
                  conditions={rule.conditions}
                  actions={rule.actions}
                  options={options}
                  runAs={rule.runAsName}
                />
                <p className="text-xs text-muted-foreground">
                  Runs as {rule.runAsName}
                  {rule.lastRun ? (
                    <>
                      , last run {rule.lastRun.at}: {STATUS_LABELS[rule.lastRun.status] ?? '—'}
                    </>
                  ) : (
                    ', not run yet'
                  )}
                </p>
              </div>
              <div className="-ml-2 flex flex-wrap items-center gap-1 border-t pt-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    run(() => setAutomationActiveAction({ id: rule.id, isActive: !rule.isActive }))
                  }
                >
                  {rule.isActive ? 'Turn off' : 'Turn on'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(rule)}>
                  Edit
                </Button>
                {confirmDelete === rule.id ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() =>
                      run(
                        () => deleteAutomationAction({ id: rule.id }),
                        () => setConfirmDelete(null),
                      )
                    }
                  >
                    Delete?
                  </Button>
                ) : (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete ${rule.name}`}
                    onClick={() => setConfirmDelete(rule.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {options.triggers.length > 0 && (
          <Button variant="outline" className="w-fit" onClick={() => setEditing('new')}>
            <Plus aria-hidden /> Build one by hand
          </Button>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Recent runs</h3>
        <p className="text-xs text-muted-foreground">
          The last 50 runs. Runs are kept for 90 days, and each one is in the audit log too.
        </p>
        {runs.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Nothing has run yet. Switch an automation on, and each run is listed here.
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border">
            {runs.map((entry) => (
              <li key={entry.id} className="flex flex-col gap-1 px-4 py-2.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{entry.automationName}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {entry.at}
                    <StatusBadge status={entry.status} />
                  </span>
                </div>
                <ul className="text-xs text-muted-foreground">
                  {entry.steps.map((step, index) => (
                    <li key={index}>
                      {ACTION_LABELS[step.type as ActionType] ?? 'Check'}:{' '}
                      {STATUS_LABELS[step.status] ?? step.status}
                      {step.message ? `: ${step.message}` : ''}
                    </li>
                  ))}
                </ul>
                {entry.subjectHref && (
                  <Link href={entry.subjectHref} className="w-fit text-xs text-primary underline">
                    Open the record
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <AutomationSheet
          key={editing === 'new' ? 'new' : editing.id}
          rule={editing === 'new' ? null : editing}
          options={options}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
