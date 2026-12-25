'use client';

import { ArrowDown, ArrowUp, Plus, Trash2, Repeat2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Badge } from '@/components/ui/badge';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

import {
  deleteAutomationAction,
  saveAutomationAction,
  setAutomationActiveAction,
} from '../actions';
import { ACTIONS_FOR, MAX_ACTIONS, PLACEHOLDERS, type ActionType, type Trigger } from '../catalog';
import type { AutomationEditorOptions, RunStep } from '../types';

export type AutomationListRow = {
  id: string;
  name: string;
  trigger: Trigger;
  conditions: Record<string, unknown>;
  isActive: boolean;
  runAsName: string;
  actions: { type: ActionType; config: Record<string, unknown> }[];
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

type Labels = { opportunity: string; opportunities: string };

const triggerLabel = (trigger: Trigger, labels: Labels) =>
  ({
    'opportunity.stage_changed': `${labels.opportunity} moves to a stage`,
    'opportunity.stale': `${labels.opportunity} has no activity in a stage`,
    'inventory.low_stock': 'Stock item runs low',
  })[trigger];

const ACTION_LABELS: Record<ActionType, string> = {
  create_task: 'Create a task',
  create_project: 'Start a project',
  notify: 'Notify people',
  draft_purchase_order: 'Draft a purchase order',
};

const STATUS_LABELS: Record<string, string> = {
  succeeded: 'Done',
  partial: 'Partly done',
  failed: 'Failed',
  skipped: 'Skipped',
  done: 'Done',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={status === 'failed' ? 'destructive' : status === 'partial' ? 'secondary' : 'outline'}
    >
      {STATUS_LABELS[status] ?? status}
    </Badge>
  );
}

const str = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback);
const num = (value: unknown, fallback: number | '') =>
  typeof value === 'number' ? value : fallback;
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

type StepDraft = {
  key: string;
  type: ActionType;
  title: string;
  dueInDays: number | '';
  assignTo: 'owner' | 'run_as' | 'user';
  userId: string;
  priority: 'low' | 'normal' | 'high';
  projectName: string;
  tasks: string;
  stageChecklist: boolean;
  to: 'owner' | 'users' | 'role';
  userIds: string[];
  roleId: string;
  message: string;
  email: boolean;
};

let keySeed = 0;
const nextKey = () => `step-${++keySeed}`;

function blankStep(type: ActionType, trigger: Trigger): StepDraft {
  const ownerless = trigger === 'inventory.low_stock';
  return {
    key: nextKey(),
    type,
    title: trigger === 'inventory.low_stock' ? 'Reorder {name}' : 'Follow up {name}',
    dueInDays: 1,
    assignTo: ownerless ? 'run_as' : 'owner',
    userId: '',
    priority: 'normal',
    projectName: 'Deliver {name}',
    tasks: '',
    stageChecklist: true,
    to: ownerless ? 'users' : 'owner',
    userIds: [],
    roleId: '',
    message: trigger === 'inventory.low_stock' ? '{name} is running low' : '{name} needs attention',
    email: false,
  };
}

function stepFromRow(action: AutomationListRow['actions'][number], trigger: Trigger): StepDraft {
  const base = blankStep(action.type, trigger);
  const c = action.config;
  if (action.type === 'create_task') {
    return {
      ...base,
      title: str(c.title, base.title),
      dueInDays: num(c.dueInDays, 1),
      assignTo: (str(c.assignTo, base.assignTo) as StepDraft['assignTo']) || base.assignTo,
      userId: str(c.userId),
      priority: (str(c.priority, 'normal') as StepDraft['priority']) || 'normal',
    };
  }
  if (action.type === 'create_project') {
    return {
      ...base,
      projectName: str(c.name, base.projectName),
      dueInDays: num(c.dueInDays, ''),
      tasks: strings(c.tasks).join('\n'),
      stageChecklist: c.stageChecklist === true,
    };
  }
  if (action.type === 'notify') {
    return {
      ...base,
      to: (str(c.to, base.to) as StepDraft['to']) || base.to,
      userIds: strings(c.userIds),
      roleId: str(c.roleId),
      message: str(c.message, base.message),
      email: c.email === true,
    };
  }
  return base;
}

function stepPayload(step: StepDraft) {
  if (step.type === 'create_task') {
    return {
      type: step.type,
      config: {
        title: step.title,
        dueInDays: step.dueInDays === '' ? 0 : step.dueInDays,
        assignTo: step.assignTo,
        userId: step.assignTo === 'user' ? step.userId : '',
        priority: step.priority,
      },
    };
  }
  if (step.type === 'create_project') {
    return {
      type: step.type,
      config: {
        name: step.projectName,
        dueInDays: step.dueInDays,
        tasks: step.tasks
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
        stageChecklist: step.stageChecklist,
      },
    };
  }
  if (step.type === 'notify') {
    return {
      type: step.type,
      config: {
        to: step.to,
        userIds: step.to === 'users' ? step.userIds : [],
        roleId: step.to === 'role' ? step.roleId : '',
        message: step.message,
        email: step.email,
      },
    };
  }
  return { type: step.type, config: {} };
}

function PeopleCheck({
  people,
  value,
  onChange,
}: {
  people: AutomationEditorOptions['members'];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="text-sm font-medium">People</legend>
      <div className="flex max-h-36 flex-col gap-1 overflow-y-auto rounded-md border p-2">
        {people.map((person) => (
          <label key={person.userId} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={value.includes(person.userId)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...value, person.userId]
                    : value.filter((id) => id !== person.userId),
                )
              }
            />
            {person.fullName}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function StepFields({
  step,
  trigger,
  options,
  labels,
  onChange,
}: {
  step: StepDraft;
  trigger: Trigger;
  options: AutomationEditorOptions;
  labels: Labels;
  onChange: (patch: Partial<StepDraft>) => void;
}) {
  const id = (name: string) => `${step.key}-${name}`;
  const ownerless = trigger === 'inventory.low_stock';
  const owner = `The ${labels.opportunity.toLowerCase()}'s owner`;

  if (step.type === 'draft_purchase_order') {
    return (
      <p className="text-sm text-muted-foreground">
        Adds the item, at its reorder quantity, to a draft order for the supplier linked on the
        item. Items running low for the same supplier collect on one draft. Nothing is sent until
        someone reviews the draft in Orders and sends it.
      </p>
    );
  }
  if (step.type === 'create_task') {
    return (
      <div className="flex flex-col gap-3">
        <Field name={id('title')} label="Task" required>
          <Input
            id={id('title')}
            value={step.title}
            maxLength={200}
            onChange={(e) => onChange({ title: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field name={id('due')} label="Due after (days)">
            <Input
              id={id('due')}
              type="number"
              min={0}
              max={365}
              value={step.dueInDays}
              onChange={(e) =>
                onChange({ dueInDays: e.target.value === '' ? '' : Number(e.target.value) })
              }
            />
          </Field>
          <Field name={id('priority')} label="Priority">
            <NativeSelect
              id={id('priority')}
              value={step.priority}
              onChange={(e) => onChange({ priority: e.target.value as StepDraft['priority'] })}
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </NativeSelect>
          </Field>
        </div>
        <Field name={id('assign')} label="Give it to">
          <NativeSelect
            id={id('assign')}
            value={step.assignTo}
            onChange={(e) => onChange({ assignTo: e.target.value as StepDraft['assignTo'] })}
          >
            {!ownerless && <option value="owner">{owner}</option>}
            <option value="run_as">The person this automation runs as</option>
            <option value="user">Someone else</option>
          </NativeSelect>
        </Field>
        {step.assignTo === 'user' && (
          <Field name={id('user')} label="Person">
            <NativeSelect
              id={id('user')}
              value={step.userId}
              onChange={(e) => onChange({ userId: e.target.value })}
            >
              <option value="">Choose…</option>
              {options.members.map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.fullName}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
      </div>
    );
  }
  if (step.type === 'create_project') {
    return (
      <div className="flex flex-col gap-3">
        <Field name={id('name')} label="Project name" required>
          <Input
            id={id('name')}
            value={step.projectName}
            maxLength={200}
            onChange={(e) => onChange({ projectName: e.target.value })}
          />
        </Field>
        <Field name={id('due')} label="Due after (days)" hint="Leave empty for no due date.">
          <Input
            id={id('due')}
            type="number"
            min={1}
            max={730}
            value={step.dueInDays}
            onChange={(e) =>
              onChange({ dueInDays: e.target.value === '' ? '' : Number(e.target.value) })
            }
          />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={step.stageChecklist}
            onChange={(e) => onChange({ stageChecklist: e.target.checked })}
          />
          <span>
            Add the checklist of the stage it moved into as tasks
            <span className="block text-xs text-muted-foreground">
              Set each stage’s checklist in Settings → Pipelines.
            </span>
          </span>
        </label>
        <Field name={id('tasks')} label="More tasks" hint="One per line, up to 30 in all.">
          <Textarea
            id={id('tasks')}
            rows={4}
            value={step.tasks}
            onChange={(e) => onChange({ tasks: e.target.value })}
          />
        </Field>
        <p className="text-xs text-muted-foreground">
          The {labels.opportunity.toLowerCase()}’s owner leads the project. A{' '}
          {labels.opportunity.toLowerCase()} gets one project at most.
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Field name={id('message')} label="Notice" required>
        <Input
          id={id('message')}
          value={step.message}
          maxLength={200}
          onChange={(e) => onChange({ message: e.target.value })}
        />
      </Field>
      <Field name={id('to')} label="Send to">
        <NativeSelect
          id={id('to')}
          value={step.to}
          onChange={(e) => onChange({ to: e.target.value as StepDraft['to'] })}
        >
          {!ownerless && <option value="owner">{owner}</option>}
          <option value="users">Chosen people</option>
          <option value="role">Everyone with a role</option>
        </NativeSelect>
      </Field>
      {step.to === 'users' && (
        <PeopleCheck
          people={options.members}
          value={step.userIds}
          onChange={(userIds) => onChange({ userIds })}
        />
      )}
      {step.to === 'role' && (
        <Field name={id('role')} label="Role">
          <NativeSelect
            id={id('role')}
            value={step.roleId}
            onChange={(e) => onChange({ roleId: e.target.value })}
          >
            <option value="">Choose…</option>
            {options.roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={step.email}
          onChange={(e) => onChange({ email: e.target.checked })}
        />
        Also email them (the email only says there is something waiting)
      </label>
    </div>
  );
}

function AutomationSheet({
  rule,
  options,
  labels,
  onClose,
}: {
  rule: AutomationListRow | null;
  options: AutomationEditorOptions;
  labels: Labels;
  onClose: () => void;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const initialTrigger = rule?.trigger ?? options.triggers[0] ?? 'opportunity.stage_changed';
  const [name, setName] = useState(rule?.name ?? '');
  const [trigger, setTrigger] = useState<Trigger>(initialTrigger);
  const [isActive, setIsActive] = useState(rule?.isActive ?? true);
  const [conditions, setConditions] = useState(() => ({
    pipelineId: str(rule?.conditions.pipelineId),
    toStageId: str(rule?.conditions.toStageId) || str(rule?.conditions.stageId),
    toCategory: str(rule?.conditions.toCategory),
    categoryId: str(rule?.conditions.categoryId),
  }));
  const [steps, setSteps] = useState<StepDraft[]>(() =>
    rule ? rule.actions.map((action) => stepFromRow(action, rule.trigger)) : [],
  );
  const allowed = ACTIONS_FOR[trigger].filter((type) => options.actions.includes(type));
  const [adding, setAdding] = useState<ActionType | ''>('');
  const pipeline = options.pipelines.find((candidate) => candidate.id === conditions.pipelineId);
  const opportunityTrigger = trigger !== 'inventory.low_stock';

  const patchStep = (key: string, patch: Partial<StepDraft>) =>
    setSteps((current) => current.map((step) => (step.key === key ? { ...step, ...patch } : step)));
  const moveStep = (index: number, by: -1 | 1) =>
    setSteps((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(index + by, 0, moved);
      return next;
    });

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{rule ? 'Edit automation' : 'New automation'}</SheetTitle>
          <SheetDescription>
            When something happens, do these steps in order. Saving makes you the person it runs as:
            each step can only do what you are allowed to do.
          </SheetDescription>
        </SheetHeader>
        <form
          className="flex flex-1 flex-col gap-4 px-4 pb-4"
          onSubmit={(event) => {
            event.preventDefault();
            run(
              () =>
                saveAutomationAction({
                  id: rule?.id,
                  name,
                  trigger,
                  isActive,
                  conditions:
                    trigger === 'inventory.low_stock'
                      ? { categoryId: conditions.categoryId }
                      : trigger === 'opportunity.stale'
                        ? { pipelineId: conditions.pipelineId, stageId: conditions.toStageId }
                        : {
                            pipelineId: conditions.pipelineId,
                            toStageId: conditions.toStageId,
                            toCategory: conditions.toStageId ? '' : conditions.toCategory,
                          },
                  actions: steps.map(stepPayload),
                }),
              onClose,
            );
          }}
        >
          <Field name="automation-name" label="Name" required>
            <Input
              id="automation-name"
              value={name}
              maxLength={120}
              placeholder="e.g. Kick off delivery when won"
              onChange={(e) => setName(e.target.value)}
            />
          </Field>

          <h3 className="pt-1 text-sm font-semibold">When</h3>
          <Field name="automation-trigger" label="This happens">
            <NativeSelect
              id="automation-trigger"
              value={trigger}
              disabled={Boolean(rule)}
              onChange={(e) => {
                const next = e.target.value as Trigger;
                setTrigger(next);
                setSteps([]);
              }}
            >
              {options.triggers.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {triggerLabel(candidate, labels)}
                </option>
              ))}
            </NativeSelect>
          </Field>

          {opportunityTrigger && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="automation-pipeline" label="Pipeline">
                <NativeSelect
                  id="automation-pipeline"
                  value={conditions.pipelineId}
                  onChange={(e) =>
                    setConditions({ ...conditions, pipelineId: e.target.value, toStageId: '' })
                  }
                >
                  <option value="">Any pipeline</option>
                  {options.pipelines.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field name="automation-stage" label="Stage">
                <NativeSelect
                  id="automation-stage"
                  value={conditions.toStageId}
                  disabled={!pipeline}
                  onChange={(e) => setConditions({ ...conditions, toStageId: e.target.value })}
                >
                  <option value="">{pipeline ? 'Any stage' : 'Choose a pipeline first'}</option>
                  {pipeline?.stages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {trigger === 'opportunity.stage_changed' && !conditions.toStageId && (
                <Field name="automation-category" label="Or any stage that is">
                  <NativeSelect
                    id="automation-category"
                    value={conditions.toCategory}
                    onChange={(e) => setConditions({ ...conditions, toCategory: e.target.value })}
                  >
                    <option value="">Open, won or lost</option>
                    <option value="open">Open</option>
                    <option value="won">Won</option>
                    <option value="lost">Lost</option>
                  </NativeSelect>
                </Field>
              )}
            </div>
          )}
          {trigger === 'opportunity.stale' && (
            <p className="text-xs text-muted-foreground">
              “No activity” uses each stage’s own “stale after” days (Settings → Pipelines). A{' '}
              {labels.opportunity.toLowerCase()} is checked once a day.
            </p>
          )}
          {trigger === 'inventory.low_stock' && (
            <>
              <Field name="automation-category" label="Category">
                <NativeSelect
                  id="automation-category"
                  value={conditions.categoryId}
                  onChange={(e) => setConditions({ ...conditions, categoryId: e.target.value })}
                >
                  <option value="">Any category</option>
                  {options.categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <p className="text-xs text-muted-foreground">
                Runs when an item’s stock drops to or below its reorder level, once each time it
                crosses.
              </p>
            </>
          )}

          <h3 className="pt-1 text-sm font-semibold">Then</h3>
          {steps.length === 0 && (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
              Add at least one step.
            </p>
          )}
          <ol className="flex flex-col gap-3">
            {steps.map((step, index) => (
              <li key={step.key} className="rounded-xl border bg-card p-3">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {index + 1}. {ACTION_LABELS[step.type]}
                  </p>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Move step up"
                      disabled={index === 0}
                      onClick={() => moveStep(index, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Move step down"
                      disabled={index === steps.length - 1}
                      onClick={() => moveStep(index, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Remove step ${index + 1}`}
                      onClick={() =>
                        setSteps((current) => current.filter((other) => other.key !== step.key))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </div>
                <StepFields
                  step={step}
                  trigger={trigger}
                  options={options}
                  labels={labels}
                  onChange={(patch) => patchStep(step.key, patch)}
                />
              </li>
            ))}
          </ol>
          {allowed.length > 0 && steps.length < MAX_ACTIONS && (
            <div className="flex flex-wrap items-end gap-2">
              <Field name="automation-add-step" label="Add a step" className="min-w-48 flex-1">
                <NativeSelect
                  id="automation-add-step"
                  value={adding}
                  onChange={(e) => setAdding(e.target.value as ActionType | '')}
                >
                  <option value="">Choose…</option>
                  {allowed.map((type) => (
                    <option key={type} value={type}>
                      {ACTION_LABELS[type]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <ActionButton
                type="button"
                variant="outline"
                reason={!adding && 'Choose a step to add first'}
                onClick={() => {
                  if (!adding) return;
                  setSteps((current) => [...current, blankStep(adding, trigger)]);
                  setAdding('');
                }}
              >
                <Plus aria-hidden /> Add
              </ActionButton>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Text can use {PLACEHOLDERS[trigger].join(' and ')}, filled in from the record. People
            who get a task or notice see the record’s name.
          </p>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Automation is on
          </label>
          <ErrorNote error={error} onDismiss={() => setError(null)} />
          <SheetFooter className="mt-auto flex-row justify-end px-0">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Saving…' : 'Save automation'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

export function AutomationsEditor({
  rules,
  runs,
  options,
  labels,
}: {
  rules: AutomationListRow[];
  runs: AutomationRunListRow[];
  options: AutomationEditorOptions;
  labels: Labels;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [editing, setEditing] = useState<AutomationListRow | 'new' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  return (
    <div className={cn('flex max-w-3xl flex-col gap-6', isPending && 'opacity-80')}>
      <section className="flex flex-col gap-3">
        {options.triggers.length === 0 && (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            Automations need the sales pipeline or inventory switched on for your business.
          </p>
        )}
        {rules.length === 0 && options.triggers.length > 0 && (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            No automations yet. For example: when a {labels.opportunity.toLowerCase()} is won, start
            a project and tell the team; when stock runs low, draft an order.
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {rules.map((rule) => (
            <li
              key={rule.id}
              className="flex flex-wrap items-start justify-between gap-2 rounded-xl border bg-card px-4 py-3"
            >
              <div className="min-w-0 space-y-1">
                <p
                  className={cn(
                    'flex flex-wrap items-center gap-2 text-sm font-medium',
                    !rule.isActive && 'text-muted-foreground',
                  )}
                >
                  <Repeat2 aria-hidden className="size-4 text-primary" />
                  {rule.name}
                  {!rule.isActive && <Badge variant="outline">Off</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">
                  When: {triggerLabel(rule.trigger, labels).toLowerCase()}, Then:{' '}
                  {rule.actions
                    .map((action) => ACTION_LABELS[action.type].toLowerCase())
                    .join(', ')}
                </p>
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
              <div className="flex items-center gap-1">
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
            <Plus aria-hidden /> Add automation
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
          labels={labels}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
