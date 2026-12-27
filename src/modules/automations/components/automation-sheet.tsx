'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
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

import { saveAutomationAction } from '../actions';
import {
  ACTIONS_FOR,
  DAYS_TRIGGERS,
  EMAIL_PLACEHOLDERS,
  MAX_ACTIONS,
  PLACEHOLDERS,
  TRIGGER_HAS_OWNER,
  type ActionType,
  type Trigger,
} from '../catalog';
import { ACTION_LABELS, capital, hourLabel, triggerLabel, weekdayName } from '../describe';
import { TICKET_PRIORITIES, type ActionInput, type Conditions } from '../schemas';
import type { AutomationEditorOptions } from '../types';

/** What the form opens with: a saved rule, or a draft from MeroAI or a ready-made one. */
export type EditableAutomation = {
  id?: string;
  name: string;
  trigger: Trigger;
  conditions: Conditions;
  isActive: boolean;
  actions: ActionInput[];
};

type Labels = AutomationEditorOptions['labels'];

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
  to: 'owner' | 'run_as' | 'users' | 'role';
  userIds: string[];
  roleId: string;
  message: string;
  email: boolean;
  subject: string;
  body: string;
  marketing: boolean;
  askFirst: boolean;
  amount: number | '';
  unit: 'hours' | 'days';
};

let keySeed = 0;
const nextKey = () => `step-${++keySeed}`;

function blankStep(type: ActionType, trigger: Trigger): StepDraft {
  const ownerless = !TRIGGER_HAS_OWNER[trigger];
  const low = trigger === 'inventory.low_stock';
  const plain = PLACEHOLDERS[trigger].length === 0;
  return {
    key: nextKey(),
    type,
    title: low ? 'Reorder {name}' : plain ? '' : 'Follow up {name}',
    dueInDays: 1,
    assignTo: ownerless ? 'run_as' : 'owner',
    userId: '',
    priority: 'normal',
    projectName: 'Deliver {name}',
    tasks: '',
    stageChecklist: true,
    to: ownerless || type === 'send_summary' ? 'run_as' : 'owner',
    userIds: [],
    roleId: '',
    message: low ? '{name} is running low' : plain ? '' : '{name} needs attention',
    email: type === 'send_summary',
    subject: '',
    body: 'Hello {first_name},\n\n\n\nKind regards,\n{my_name}\n{business}',
    marketing: trigger === 'contact.birthday',
    askFirst: true,
    amount: 2,
    unit: 'days',
  };
}

function stepFromAction(action: ActionInput, trigger: Trigger): StepDraft {
  const base = blankStep(action.type, trigger);
  switch (action.type) {
    case 'create_task':
      return { ...base, ...action.config, userId: action.config.userId ?? '' };
    case 'create_project':
      return {
        ...base,
        projectName: action.config.name,
        dueInDays: action.config.dueInDays ?? '',
        tasks: action.config.tasks.join('\n'),
        stageChecklist: action.config.stageChecklist,
      };
    case 'notify':
    case 'send_summary':
      return { ...base, ...action.config, roleId: action.config.roleId ?? '' };
    default:
      return { ...base, ...action.config };
  }
}

function stepPayload(step: StepDraft) {
  const people = {
    to: step.to,
    userIds: step.to === 'users' ? step.userIds : [],
    roleId: step.to === 'role' ? step.roleId : '',
    email: step.email,
  };
  switch (step.type) {
    case 'create_task':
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
    case 'create_project':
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
    case 'notify':
      return { type: step.type, config: { ...people, message: step.message } };
    case 'send_summary':
      return { type: step.type, config: people };
    case 'send_email':
      return {
        type: step.type,
        config: {
          subject: step.subject,
          body: step.body,
          marketing: step.marketing,
          askFirst: step.askFirst,
        },
      };
    case 'remind_invoice':
      return { type: step.type, config: { askFirst: step.askFirst } };
    case 'wait':
      return { type: step.type, config: { amount: step.amount, unit: step.unit } };
    default:
      return { type: step.type, config: {} };
  }
}

type ConditionDraft = {
  pipelineId: string;
  stageId: string;
  toCategory: string;
  categoryId: string;
  sourceId: string;
  days: number | '';
  priority: string;
  minRating: string;
  maxRating: string;
  frequency: 'daily' | 'weekdays' | 'weekly' | 'monthly';
  weekday: number;
  dayOfMonth: number;
  hour: number;
};

const conditionDraft = (trigger: Trigger, c: Conditions = {}): ConditionDraft => ({
  pipelineId: c.pipelineId ?? '',
  stageId: c.toStageId ?? c.stageId ?? '',
  toCategory: c.toCategory ?? '',
  categoryId: c.categoryId ?? '',
  sourceId: c.sourceId ?? '',
  days: c.days ?? DAYS_TRIGGERS[trigger] ?? 1,
  priority: c.priority ?? '',
  minRating: c.minRating ? String(c.minRating) : '',
  maxRating: c.maxRating ? String(c.maxRating) : '',
  frequency: c.frequency ?? 'weekly',
  weekday: c.weekday ?? 1,
  dayOfMonth: c.dayOfMonth ?? 1,
  hour: c.hour ?? 8,
});

/** Only what this trigger uses; the schema drops the rest anyway. */
const conditionPayload = (trigger: Trigger, c: ConditionDraft): Record<string, unknown> =>
  trigger === 'opportunity.stage_changed'
    ? {
        pipelineId: c.pipelineId,
        toStageId: c.stageId,
        toCategory: c.stageId ? '' : c.toCategory,
      }
    : { ...c };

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

function AskFirst({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        Ask me before each one is sent
        <span className="block text-xs text-muted-foreground">
          {checked
            ? 'You see the exact email first and can change it.'
            : 'Emails go to customers by themselves, in your name.'}
        </span>
      </span>
    </label>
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
  const ownerless = !TRIGGER_HAS_OWNER[trigger];
  const owner = trigger.startsWith('opportunity.')
    ? `The ${labels.opportunity}’s owner`
    : 'Whoever looks after it';

  if (step.type === 'draft_purchase_order') {
    return (
      <p className="text-sm text-muted-foreground">
        Adds the item, at its reorder quantity, to a draft order for the supplier linked on the
        item. Items running low for the same supplier collect on one draft. Nothing is sent until
        someone reviews the draft in Orders and sends it.
      </p>
    );
  }
  if (step.type === 'wait') {
    return (
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-3">
          <Field name={id('amount')} label="Wait for">
            <Input
              id={id('amount')}
              type="number"
              min={1}
              max={90}
              value={step.amount}
              onChange={(e) =>
                onChange({ amount: e.target.value === '' ? '' : Number(e.target.value) })
              }
            />
          </Field>
          <Field name={id('unit')} label="Unit">
            <NativeSelect
              id={id('unit')}
              value={step.unit}
              onChange={(e) => onChange({ unit: e.target.value as StepDraft['unit'] })}
            >
              <option value="days">Days</option>
              <option value="hours">Hours</option>
            </NativeSelect>
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          Before going on, it checks the rest is still needed. An invoice paid or a quote answered
          in the meantime stops it there.
        </p>
      </div>
    );
  }
  if (step.type === 'remind_invoice') {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          Writes a reminder from the invoice’s own number, amount and due date. It is friendly at
          first and firmer the later the invoice gets.
        </p>
        <AskFirst checked={step.askFirst} onChange={(askFirst) => onChange({ askFirst })} />
      </div>
    );
  }
  if (step.type === 'send_email') {
    return (
      <div className="flex flex-col gap-3">
        <Field name={id('subject')} label="Subject" required>
          <Input
            id={id('subject')}
            value={step.subject}
            maxLength={150}
            onChange={(e) => onChange({ subject: e.target.value })}
          />
        </Field>
        <Field
          name={id('body')}
          label="Email"
          required
          hint={`Filled in for each customer: ${[...EMAIL_PLACEHOLDERS, ...PLACEHOLDERS[trigger]]
            .filter((field) => field !== '{review_link}' || options.hasReviewLink)
            .join(', ')}`}
        >
          <Textarea
            id={id('body')}
            rows={9}
            value={step.body}
            maxLength={4000}
            onChange={(e) => onChange({ body: e.target.value })}
          />
        </Field>
        <AskFirst checked={step.askFirst} onChange={(askFirst) => onChange({ askFirst })} />
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={step.marketing}
            onChange={(e) => onChange({ marketing: e.target.checked })}
          />
          <span>
            This is marketing
            <span className="block text-xs text-muted-foreground">
              Offers, greetings and requests for reviews. By law these go only to people who agreed,
              and each one says how to stop them. Meroidea does both for you.
            </span>
          </span>
        </label>
      </div>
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
            <option value="run_as">Me</option>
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
          The {labels.opportunity}’s owner leads the project. A {labels.opportunity} gets one
          project at most.
        </p>
      </div>
    );
  }
  const summary = step.type === 'send_summary';
  return (
    <div className="flex flex-col gap-3">
      {summary ? (
        <p className="text-sm text-muted-foreground">
          Overdue and due tasks, money owed, quotes waiting, open tickets, low stock, leave to
          answer and new reviews. Each person sees only what they have access to.
        </p>
      ) : (
        <Field name={id('message')} label="Notice" required>
          <Input
            id={id('message')}
            value={step.message}
            maxLength={200}
            onChange={(e) => onChange({ message: e.target.value })}
          />
        </Field>
      )}
      <Field name={id('to')} label="Send to">
        <NativeSelect
          id={id('to')}
          value={step.to}
          onChange={(e) => onChange({ to: e.target.value as StepDraft['to'] })}
        >
          {!ownerless && !summary && <option value="owner">{owner}</option>}
          <option value="run_as">Me</option>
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

export function AutomationSheet({
  rule,
  options,
  onClose,
  onSaved = onClose,
}: {
  rule: EditableAutomation | null;
  options: AutomationEditorOptions;
  onClose: () => void;
  /** Called instead of `onClose` once it is saved. */
  onSaved?: () => void;
}) {
  const { labels } = options;
  const { run, error, isPending, setError } = useActionRunner();
  const initialTrigger = rule?.trigger ?? options.triggers[0] ?? 'opportunity.stage_changed';
  const [name, setName] = useState(rule?.name ?? '');
  const [trigger, setTrigger] = useState<Trigger>(initialTrigger);
  const [isActive, setIsActive] = useState(rule?.isActive ?? true);
  const [conditions, setConditions] = useState(() =>
    conditionDraft(initialTrigger, rule?.conditions),
  );
  const patchConditions = (patch: Partial<ConditionDraft>) =>
    setConditions((current) => ({ ...current, ...patch }));
  const [steps, setSteps] = useState<StepDraft[]>(() =>
    rule ? rule.actions.map((action) => stepFromAction(action, rule.trigger)) : [],
  );
  const allowed = ACTIONS_FOR[trigger].filter((type) => options.actions.includes(type));
  const [adding, setAdding] = useState<ActionType | ''>('');
  const pipeline = options.pipelines.find((candidate) => candidate.id === conditions.pipelineId);
  const opportunityTrigger = trigger.startsWith('opportunity.');
  const saved = Boolean(rule?.id);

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
          <SheetTitle>{saved ? 'Edit automation' : 'New automation'}</SheetTitle>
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
                  conditions: conditionPayload(trigger, conditions),
                  actions: steps.map(stepPayload),
                }),
              onSaved,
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
              disabled={saved}
              onChange={(e) => {
                const next = e.target.value as Trigger;
                setTrigger(next);
                setConditions(conditionDraft(next));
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
                  onChange={(e) => patchConditions({ pipelineId: e.target.value, stageId: '' })}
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
                  value={conditions.stageId}
                  disabled={!pipeline}
                  onChange={(e) => patchConditions({ stageId: e.target.value })}
                >
                  <option value="">{pipeline ? 'Any stage' : 'Choose a pipeline first'}</option>
                  {pipeline?.stages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {trigger === 'opportunity.stage_changed' && !conditions.stageId && (
                <Field name="automation-category" label="Or any stage that is">
                  <NativeSelect
                    id="automation-category"
                    value={conditions.toCategory}
                    onChange={(e) => patchConditions({ toCategory: e.target.value })}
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
              {labels.opportunity} is checked once a day.
            </p>
          )}
          {trigger === 'inventory.low_stock' && (
            <>
              <Field name="automation-category" label="Category">
                <NativeSelect
                  id="automation-category"
                  value={conditions.categoryId}
                  onChange={(e) => patchConditions({ categoryId: e.target.value })}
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

          {trigger === 'contact.created' && options.sources.length > 0 && (
            <Field name="automation-source" label="Where they came from">
              <NativeSelect
                id="automation-source"
                value={conditions.sourceId}
                onChange={(e) => patchConditions({ sourceId: e.target.value })}
              >
                <option value="">Anywhere</option>
                {options.sources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {trigger in DAYS_TRIGGERS && (
            <Field
              name="automation-days"
              label={trigger === 'quote.unanswered' ? 'Days since it was sent' : 'Days overdue'}
              hint="Ones already past this are left alone, so switching it on never sends a pile at once."
            >
              <Input
                id="automation-days"
                type="number"
                min={1}
                max={90}
                value={conditions.days}
                onChange={(e) =>
                  patchConditions({ days: e.target.value === '' ? '' : Number(e.target.value) })
                }
              />
            </Field>
          )}
          {trigger === 'ticket.created' && (
            <Field name="automation-priority" label="Priority">
              <NativeSelect
                id="automation-priority"
                value={conditions.priority}
                onChange={(e) => patchConditions({ priority: e.target.value })}
              >
                <option value="">Any priority</option>
                {TICKET_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {capital(priority)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {trigger === 'review.received' && (
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ['minRating', 'At least', 'Any'],
                  ['maxRating', 'At most', 'Any'],
                ] as const
              ).map(([key, label, any]) => (
                <Field key={key} name={`automation-${key}`} label={label}>
                  <NativeSelect
                    id={`automation-${key}`}
                    value={conditions[key]}
                    onChange={(e) => patchConditions({ [key]: e.target.value })}
                  >
                    <option value="">{any}</option>
                    {[1, 2, 3, 4, 5].map((stars) => (
                      <option key={stars} value={stars}>
                        {stars} star{stars === 1 ? '' : 's'}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ))}
            </div>
          )}
          {trigger === 'schedule' && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field name="automation-frequency" label="How often">
                <NativeSelect
                  id="automation-frequency"
                  value={conditions.frequency}
                  onChange={(e) =>
                    patchConditions({ frequency: e.target.value as ConditionDraft['frequency'] })
                  }
                >
                  <option value="daily">Every day</option>
                  <option value="weekdays">Every weekday</option>
                  <option value="weekly">Every week</option>
                  <option value="monthly">Every month</option>
                </NativeSelect>
              </Field>
              {conditions.frequency === 'weekly' && (
                <Field name="automation-weekday" label="On">
                  <NativeSelect
                    id="automation-weekday"
                    value={conditions.weekday}
                    onChange={(e) => patchConditions({ weekday: Number(e.target.value) })}
                  >
                    {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                      <option key={day} value={day}>
                        {weekdayName(day)}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              {conditions.frequency === 'monthly' && (
                <Field name="automation-day" label="Day of the month">
                  <NativeSelect
                    id="automation-day"
                    value={conditions.dayOfMonth}
                    onChange={(e) => patchConditions({ dayOfMonth: Number(e.target.value) })}
                  >
                    {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                      <option key={day} value={day}>
                        {day}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              <Field name="automation-hour" label="At">
                <NativeSelect
                  id="automation-hour"
                  value={conditions.hour}
                  onChange={(e) => patchConditions({ hour: Number(e.target.value) })}
                >
                  {Array.from({ length: 17 }, (_, index) => index + 5).map((hour) => (
                    <option key={hour} value={hour}>
                      {hourLabel(hour)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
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
          {PLACEHOLDERS[trigger].length > 0 && (
            <p className="text-xs text-muted-foreground">
              Text can use {PLACEHOLDERS[trigger].join(' and ')}, filled in from the record. People
              who get a task or notice see the record’s name.
            </p>
          )}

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
