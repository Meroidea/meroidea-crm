import 'server-only';

import { z } from 'zod';

import { matchMember } from '@/modules/ai/tools/shared';

import {
  ACTION_TYPES,
  ACTIONS_FOR,
  DAYS_TRIGGERS,
  EMAIL_PLACEHOLDERS,
  PLACEHOLDERS,
  TRIGGER_HAS_OWNER,
  TRIGGERS,
} from './catalog';
import { ACTION_LABELS, triggerLabel } from './describe';
import { saveAutomationSchema, TICKET_PRIORITIES, type AutomationDraft } from './schemas';
import type { AutomationEditorOptions } from './types';

/**
 * What MeroAI writes when someone describes an automation (ADR-148), and how it becomes a rule.
 * The model only ever names things ("the Proposal stage", "Sam"); this code finds them among what
 * the business really has, asks when a name fits none or several, and then puts the result through
 * the same checks as the form. So a rule can never point at something the model made up.
 */

const words = (max: number) => z.string().trim().max(max).nullish();
const count = z.number().int().nullish();

const stepSchema = z.object({
  type: z.enum(ACTION_TYPES),
  to: z.enum(['owner', 'me', 'people', 'role']).nullish(),
  people: z.array(z.string().trim().max(120)).max(20).nullish(),
  role: words(120),
  text: words(200),
  subject: words(150),
  body: words(4000),
  marketing: z.boolean().nullish(),
  sendWithoutAsking: z.boolean().nullish(),
  alsoEmail: z.boolean().nullish(),
  dueInDays: count,
  priority: z.enum(['low', 'normal', 'high']).nullish(),
  tasks: z.array(z.string().trim().max(200)).max(30).nullish(),
  waitAmount: count,
  waitUnit: z.enum(['hours', 'days']).nullish(),
});

export const builderAnswerSchema = z.object({
  outcome: z.enum(['ready', 'question', 'cannot']),
  message: z.string().trim().min(1).max(1200),
  choices: z.array(z.string().trim().min(1).max(80)).max(6).nullish(),
  automation: z
    .object({
      name: z.string().trim().min(1).max(120),
      trigger: z.enum(TRIGGERS),
      days: count,
      pipeline: words(120),
      stage: words(120),
      stageOutcome: z.enum(['open', 'won', 'lost']).nullish(),
      category: words(120),
      source: words(120),
      ticketPriority: z.enum(TICKET_PRIORITIES).nullish(),
      minStars: count,
      maxStars: count,
      frequency: z.enum(['daily', 'weekdays', 'weekly', 'monthly']).nullish(),
      weekday: count,
      dayOfMonth: count,
      hour: count,
      steps: z.array(stepSchema).min(1).max(10),
    })
    .nullish(),
});
export type BuilderAnswer = z.output<typeof builderAnswerSchema>;
export type NamedAutomation = NonNullable<BuilderAnswer['automation']>;

const text = { type: ['string', 'null'] };
const whole = { type: ['integer', 'null'] };
const flag = { type: ['boolean', 'null'] };
const oneOf = (values: readonly string[]) => ({
  type: ['string', 'null'],
  enum: [...values, null],
});

export const builderJsonSchema = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['ready', 'question', 'cannot'] },
    message: { type: 'string', description: 'What to say to the person, in plain everyday words.' },
    choices: {
      type: ['array', 'null'],
      items: { type: 'string' },
      description: 'Short answers they can tap, for a question.',
    },
    automation: {
      type: ['object', 'null'],
      properties: {
        name: { type: 'string', description: 'A short name, at most six words.' },
        trigger: { type: 'string', enum: [...TRIGGERS] },
        days: { ...whole, description: 'Days after the due or sent date, 1 to 90.' },
        pipeline: text,
        stage: text,
        stageOutcome: oneOf(['open', 'won', 'lost']),
        category: text,
        source: text,
        ticketPriority: oneOf(TICKET_PRIORITIES),
        minStars: whole,
        maxStars: whole,
        frequency: oneOf(['daily', 'weekdays', 'weekly', 'monthly']),
        weekday: { ...whole, description: '1 Monday to 7 Sunday.' },
        dayOfMonth: { ...whole, description: '1 to 28.' },
        hour: { ...whole, description: '24-hour, 5 to 21.' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: [...ACTION_TYPES] },
              to: oneOf(['owner', 'me', 'people', 'role']),
              people: { type: ['array', 'null'], items: { type: 'string' } },
              role: text,
              text: {
                ...text,
                description:
                  'The task title, project name or notice. One line, at most 200 letters.',
              },
              subject: text,
              body: text,
              marketing: flag,
              sendWithoutAsking: flag,
              alsoEmail: flag,
              dueInDays: whole,
              priority: oneOf(['low', 'normal', 'high']),
              tasks: { type: ['array', 'null'], items: { type: 'string' } },
              waitAmount: whole,
              waitUnit: oneOf(['hours', 'days']),
            },
            required: ['type'],
          },
        },
      },
      required: ['name', 'trigger', 'steps'],
    },
  },
  required: ['outcome', 'message'],
};

export type Resolved =
  | { kind: 'ready'; draft: AutomationDraft }
  /** Only the person can say. */
  | { kind: 'question'; message: string; choices: string[] }
  /** The model's own slip, in words it can act on. */
  | { kind: 'fix'; message: string };

type Named = { id: string; name: string };

const fold = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

/** The one item a name means: the same name, else the only one containing it. */
function find<T extends Named>(items: T[], name: string): T | null {
  const wanted = fold(name);
  const exact = items.filter((item) => fold(item.name) === wanted);
  if (exact.length === 1) return exact[0] ?? null;
  const partial = items.filter((item) => fold(item.name).includes(wanted));
  return exact.length === 0 && partial.length === 1 ? (partial[0] ?? null) : null;
}

const choose = (message: string, items: Named[]): Resolved => ({
  kind: 'question',
  message,
  choices: [...new Set(items.map((item) => item.name))].slice(0, 6),
});

function unknownFields(used: string, allowed: readonly string[]): Resolved | null {
  const wrong = (used.match(/\{[^{}]*\}/g) ?? []).filter((field) => !allowed.includes(field));
  return wrong.length
    ? {
        kind: 'fix',
        message: `${wrong.join(', ')} cannot be filled in. Only these can: ${allowed.join(', ') || 'none'}. Rewrite without it.`,
      }
    : null;
}

function memberNames(from: AutomationEditorOptions): Named[] {
  return from.members.map((member) => ({ id: member.userId, name: member.fullName }));
}

export function resolveAutomation(
  named: NamedAutomation,
  options: AutomationEditorOptions,
): Resolved {
  const { trigger } = named;
  if (!options.triggers.includes(trigger)) {
    return {
      kind: 'fix',
      message: `The trigger ${trigger} is not available to this person. Answer with "cannot" and say what is available instead.`,
    };
  }

  const conditions: Record<string, unknown> = {};
  if (trigger === 'opportunity.stage_changed' || trigger === 'opportunity.stale') {
    let pipeline = named.pipeline ? find(options.pipelines, named.pipeline) : null;
    if (named.pipeline && !pipeline) {
      return choose(`Which pipeline do you mean by “${named.pipeline}”?`, options.pipelines);
    }
    if (named.stage) {
      const stageName = named.stage;
      const places = (pipeline ? [pipeline] : options.pipelines).flatMap((candidate) => {
        const stage = find(candidate.stages, stageName);
        return stage ? [{ pipeline: candidate, stage }] : [];
      });
      if (places.length === 0) {
        return choose(
          `I can’t find a stage called “${stageName}”. Which stage do you mean?`,
          (pipeline ? [pipeline] : options.pipelines).flatMap((candidate) => candidate.stages),
        );
      }
      if (places.length > 1) {
        return choose(
          `More than one pipeline has a “${stageName}” stage. Which pipeline?`,
          places.map((place) => place.pipeline),
        );
      }
      pipeline = places[0]?.pipeline ?? null;
      conditions[trigger === 'opportunity.stale' ? 'stageId' : 'toStageId'] = places[0]?.stage.id;
    } else if (trigger === 'opportunity.stage_changed') {
      conditions.toCategory = named.stageOutcome ?? null;
    }
    conditions.pipelineId = pipeline?.id ?? null;
  }
  if (trigger === 'inventory.low_stock' && named.category) {
    const category = find(options.categories, named.category);
    if (!category) {
      return choose(`Which stock category do you mean by “${named.category}”?`, options.categories);
    }
    conditions.categoryId = category.id;
  }
  if (trigger === 'contact.created' && named.source) {
    const source = find(options.sources, named.source);
    if (!source) return choose(`Which source do you mean by “${named.source}”?`, options.sources);
    conditions.sourceId = source.id;
  }
  if (DAYS_TRIGGERS[trigger]) conditions.days = named.days ?? DAYS_TRIGGERS[trigger];
  if (trigger === 'ticket.created') conditions.priority = named.ticketPriority ?? null;
  if (trigger === 'review.received') {
    conditions.minRating = named.minStars ?? null;
    conditions.maxRating = named.maxStars ?? null;
  }
  if (trigger === 'schedule') {
    if (!named.frequency) {
      return {
        kind: 'question',
        message: 'How often should this happen?',
        choices: ['Every day', 'Every weekday', 'Every Monday', 'On the 1st of each month'],
      };
    }
    Object.assign(conditions, {
      frequency: named.frequency,
      weekday: named.weekday ?? 1,
      dayOfMonth: named.dayOfMonth ?? 1,
      hour: named.hour ?? 8,
    });
  }

  const actions: { type: string; config: Record<string, unknown> }[] = [];
  for (const step of named.steps) {
    if (!ACTIONS_FOR[trigger].includes(step.type) || !options.actions.includes(step.type)) {
      const allowed = ACTIONS_FOR[trigger].filter((type) => options.actions.includes(type));
      return {
        kind: 'fix',
        message: `The step ${step.type} cannot follow ${trigger} here. Allowed steps: ${allowed.join(', ')}. If none does what was asked, answer with "cannot".`,
      };
    }

    // Whom it is for: people by name, a role by name, the record's owner, or the person asking.
    const hasOwner = TRIGGER_HAS_OWNER[trigger];
    const userIds: string[] = [];
    let roleId: string | null = null;
    let to: 'owner' | 'run_as' | 'users' | 'role' = 'run_as';
    if (step.to === 'owner' && hasOwner) to = 'owner';
    if (step.to === 'people') {
      if (!step.people?.length) return choose('Who should this go to?', memberNames(options));
      for (const name of step.people) {
        const match = matchMember(options.members, name);
        if (match.kind !== 'found') {
          const names = match.kind === 'ambiguous' ? match.names : [];
          return choose(
            names.length
              ? `Which ${name} do you mean?`
              : `I can’t find “${name}” in your team. Who should this go to?`,
            names.length ? names.map((each) => ({ id: each, name: each })) : memberNames(options),
          );
        }
        userIds.push(match.member.userId);
      }
      to = 'users';
    }
    if (step.to === 'role') {
      const role = step.role ? find(options.roles, step.role) : null;
      if (!role) return choose('Which role should this go to?', options.roles);
      roleId = role.id;
      to = 'role';
    }

    const askFirst = step.sendWithoutAsking !== true;
    switch (step.type) {
      case 'send_email': {
        const used = `${step.subject ?? ''} ${step.body ?? ''}`;
        const wrong = unknownFields(used, [...PLACEHOLDERS[trigger], ...EMAIL_PLACEHOLDERS]);
        if (wrong) return wrong;
        if (used.includes('{review_link}') && !options.hasReviewLink) {
          return {
            kind: 'question',
            message:
              'There’s no review page to link to yet. Create one in Customer care, Reviews, then ask me again. Or I can write the email without a link.',
            choices: ['Write it without a link'],
          };
        }
        actions.push({
          type: step.type,
          config: {
            subject: step.subject ?? '',
            body: step.body ?? '',
            marketing: step.marketing === true,
            askFirst,
          },
        });
        break;
      }
      case 'remind_invoice':
        actions.push({ type: step.type, config: { askFirst } });
        break;
      case 'create_task':
        if (to === 'role' || userIds.length > 1) {
          return {
            kind: 'question',
            message: 'A task belongs to one person. Who should get it?',
            choices: options.members.slice(0, 6).map((member) => member.fullName),
          };
        }
        actions.push({
          type: step.type,
          config: {
            title: step.text ?? '',
            dueInDays: step.dueInDays ?? 1,
            assignTo: to === 'users' ? 'user' : to,
            userId: userIds[0] ?? null,
            priority: step.priority ?? 'normal',
          },
        });
        break;
      case 'create_project':
        actions.push({
          type: step.type,
          config: {
            name: step.text ?? '',
            dueInDays: step.dueInDays || null,
            tasks: (step.tasks ?? []).filter(Boolean),
            stageChecklist: false,
          },
        });
        break;
      case 'notify':
      case 'send_summary':
        actions.push({
          type: step.type,
          config: {
            to: step.type === 'send_summary' && to === 'owner' ? 'run_as' : to,
            userIds,
            roleId,
            email: step.alsoEmail === true,
            ...(step.type === 'notify' ? { message: step.text ?? '' } : {}),
          },
        });
        break;
      case 'wait':
        actions.push({
          type: step.type,
          config: { amount: step.waitAmount ?? 1, unit: step.waitUnit ?? 'days' },
        });
        break;
      case 'draft_purchase_order':
        actions.push({ type: step.type, config: {} });
    }
    if (step.type !== 'send_email' && step.text) {
      const wrong = unknownFields(step.text, PLACEHOLDERS[trigger]);
      if (wrong) return wrong;
    }
  }

  // The same checks as the form: nothing gets in through MeroAI that a person could not save.
  const checked = saveAutomationSchema.safeParse({
    name: named.name,
    trigger,
    conditions,
    actions,
    isActive: false,
  });
  if (!checked.success) {
    const issue = checked.error.issues[0];
    return {
      kind: 'fix',
      message: `The automation is not valid at ${issue?.path.join('.') || 'the top'}: ${issue?.message ?? 'check it'}.`,
    };
  }
  const { name, conditions: clean, actions: steps } = checked.data;
  return { kind: 'ready', draft: { name, trigger, conditions: clean, actions: steps } };
}

/** What this person's business can automate, for the model: names only, never an id. */
export function builderCatalogue(options: AutomationEditorOptions) {
  return {
    triggers: options.triggers.map((trigger) => ({
      trigger,
      means: triggerLabel(trigger, options.labels),
      hasOwner: TRIGGER_HAS_OWNER[trigger],
      canFillIn: PLACEHOLDERS[trigger],
      steps: ACTIONS_FOR[trigger].filter((type) => options.actions.includes(type)),
    })),
    steps: options.actions.map((type) => ({ type, means: ACTION_LABELS[type] })),
    pipelines: options.pipelines.map((pipeline) => ({
      name: pipeline.name,
      stages: pipeline.stages.map((stage) => `${stage.name} (${stage.category})`),
    })),
    stockCategories: options.categories.slice(0, 60).map((category) => category.name),
    sources: options.sources.slice(0, 40).map((source) => source.name),
    team: options.members.slice(0, 100).map((member) => member.fullName),
    roles: options.roles.map((role) => role.name),
    reviewPageExists: options.hasReviewLink,
  };
}
