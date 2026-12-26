import { z } from 'zod';

import {
  ACTION_TYPES,
  ACTIONS_FOR,
  MAX_ACTIONS,
  MAX_NOTIFY_PEOPLE,
  MAX_PROJECT_TASKS,
  MAX_WAIT_DAYS,
  TRIGGER_HAS_OWNER,
  TRIGGERS,
  type Trigger,
} from './catalog';

/** Empty, null or missing all mean "any": a saved rule stores null and is parsed again. */
const optionalId = z
  .union([z.literal(''), z.uuid()])
  .nullish()
  .transform((value) => value || null);

const optionalInt = (min: number, max: number) =>
  z
    .union([z.literal(''), z.coerce.number().int().min(min).max(max)])
    .nullish()
    .transform((value) => (value === '' || value == null ? null : value));

const text = (max: number, message: string) => z.string().trim().min(1, message).max(max);

export const stageChangedConditionsSchema = z.object({
  pipelineId: optionalId,
  toStageId: optionalId,
  toCategory: z
    .union([z.literal(''), z.enum(['open', 'won', 'lost'])])
    .nullish()
    .transform((value) => value || null),
});
export const staleConditionsSchema = z.object({ pipelineId: optionalId, stageId: optionalId });
export const lowStockConditionsSchema = z.object({ categoryId: optionalId });
export const contactConditionsSchema = z.object({ sourceId: optionalId });
export const daysConditionsSchema = z.object({ days: z.coerce.number().int().min(1).max(90) });
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const ticketConditionsSchema = z.object({
  priority: z
    .union([z.literal(''), z.enum(TICKET_PRIORITIES)])
    .nullish()
    .transform((value) => value || null),
});
export const reviewConditionsSchema = z
  .object({ minRating: optionalInt(1, 5), maxRating: optionalInt(1, 5) })
  .refine((value) => (value.minRating ?? 1) <= (value.maxRating ?? 5), {
    message: 'The lowest rating is above the highest',
    path: ['maxRating'],
  });
export const scheduleConditionsSchema = z.object({
  frequency: z.enum(['daily', 'weekdays', 'weekly', 'monthly']),
  /** 1 Monday to 7 Sunday, for weekly. */
  weekday: z.coerce.number().int().min(1).max(7).default(1),
  /** At most 28, so it comes round every month. */
  dayOfMonth: z.coerce.number().int().min(1).max(28).default(1),
  hour: z.coerce.number().int().min(5).max(21).default(8),
});
const noConditionsSchema = z.object({});

const CONDITIONS = {
  'contact.created': contactConditionsSchema,
  'contact.birthday': noConditionsSchema,
  'opportunity.stage_changed': stageChangedConditionsSchema,
  'opportunity.stale': staleConditionsSchema,
  'quote.unanswered': daysConditionsSchema,
  'quote.accepted': noConditionsSchema,
  'invoice.overdue': daysConditionsSchema,
  'invoice.paid': noConditionsSchema,
  'task.overdue': daysConditionsSchema,
  'ticket.created': ticketConditionsSchema,
  'review.received': reviewConditionsSchema,
  'leave.requested': noConditionsSchema,
  'inventory.low_stock': lowStockConditionsSchema,
  schedule: scheduleConditionsSchema,
} satisfies Record<Trigger, z.ZodType>;

export const conditionsSchemaFor = (trigger: Trigger): z.ZodType<Conditions> => CONDITIONS[trigger];

export type StageChangedConditions = z.output<typeof stageChangedConditionsSchema>;
export type StaleConditions = z.output<typeof staleConditionsSchema>;
export type LowStockConditions = z.output<typeof lowStockConditionsSchema>;
export type ScheduleConditions = z.output<typeof scheduleConditionsSchema>;
/** One loose shape for reading: which keys are there depends on the trigger. */
export type Conditions = Partial<
  StageChangedConditions &
    StaleConditions &
    LowStockConditions &
    z.output<typeof contactConditionsSchema> &
    z.output<typeof daysConditionsSchema> &
    z.output<typeof ticketConditionsSchema> &
    z.output<typeof reviewConditionsSchema> &
    ScheduleConditions
>;

export const createTaskConfigSchema = z
  .object({
    title: text(200, 'What should the task say?'),
    dueInDays: z.coerce.number().int().min(0).max(365),
    assignTo: z.enum(['owner', 'run_as', 'user']),
    userId: optionalId,
    priority: z.enum(['low', 'normal', 'high']).default('normal'),
  })
  .refine((value) => value.assignTo !== 'user' || value.userId, {
    message: 'Choose who gets the task',
    path: ['userId'],
  });

export const createProjectConfigSchema = z.object({
  name: text(200, 'Name the project'),
  dueInDays: z
    .union([z.literal(''), z.null(), z.coerce.number().int().min(1).max(730)])
    .optional()
    .transform((value) => (value === '' || value === undefined ? null : value)),
  tasks: z
    .array(z.string().trim().min(1).max(200))
    .max(MAX_PROJECT_TASKS, `At most ${MAX_PROJECT_TASKS} tasks`)
    .default([]),
  /** Add the checklist of the stage the opportunity entered as the project's first tasks. */
  stageChecklist: z.boolean().default(false),
});

const recipients = {
  userIds: z.array(z.uuid()).max(MAX_NOTIFY_PEOPLE).default([]),
  roleId: optionalId,
  email: z.boolean().default(false),
};
const somebody = (value: { to: string; userIds: string[] }) =>
  value.to !== 'users' || value.userIds.length > 0;
const someRole = (value: { to: string; roleId: string | null }) =>
  value.to !== 'role' || Boolean(value.roleId);

export const notifyConfigSchema = z
  .object({
    to: z.enum(['owner', 'run_as', 'users', 'role']),
    ...recipients,
    message: text(200, 'What should the notice say?'),
  })
  .refine(somebody, { message: 'Choose at least one person', path: ['userIds'] })
  .refine(someRole, { message: 'Choose a role', path: ['roleId'] });

export const summaryConfigSchema = z
  .object({ to: z.enum(['run_as', 'users', 'role']), ...recipients })
  .refine(somebody, { message: 'Choose at least one person', path: ['userIds'] })
  .refine(someRole, { message: 'Choose a role', path: ['roleId'] });

export const emailConfigSchema = z.object({
  subject: text(150, 'Give the email a subject'),
  body: text(4000, 'Write the email'),
  /** Offers and promotions: only to people who agreed to marketing (Spam Act 2003). */
  marketing: z.boolean().default(false),
  /** Wait for a person's OK before each one goes. */
  askFirst: z.boolean().default(true),
});

/** The words come from the invoice's own figures (ADR-077), never from the rule. */
export const reminderConfigSchema = z.object({ askFirst: z.boolean().default(true) });

export const waitConfigSchema = z
  .object({
    amount: z.coerce.number().int().min(1).max(MAX_WAIT_DAYS),
    unit: z.enum(['hours', 'days']),
  })
  .refine((value) => value.unit === 'days' || value.amount <= 72, {
    message: 'For longer than 72 hours, wait in days',
    path: ['amount'],
  });

export const draftOrderConfigSchema = z.object({});

export const actionInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_task'), config: createTaskConfigSchema }),
  z.object({ type: z.literal('create_project'), config: createProjectConfigSchema }),
  z.object({ type: z.literal('notify'), config: notifyConfigSchema }),
  z.object({ type: z.literal('draft_purchase_order'), config: draftOrderConfigSchema }),
  z.object({ type: z.literal('send_email'), config: emailConfigSchema }),
  z.object({ type: z.literal('remind_invoice'), config: reminderConfigSchema }),
  z.object({ type: z.literal('send_summary'), config: summaryConfigSchema }),
  z.object({ type: z.literal('wait'), config: waitConfigSchema }),
]);
export type ActionInput = z.output<typeof actionInputSchema>;
export type CreateTaskConfig = z.output<typeof createTaskConfigSchema>;
export type CreateProjectConfig = z.output<typeof createProjectConfigSchema>;
export type NotifyConfig = z.output<typeof notifyConfigSchema>;
export type SummaryConfig = z.output<typeof summaryConfigSchema>;

export const saveAutomationSchema = z
  .object({
    id: z.uuid().optional(),
    name: text(120, 'Name the automation'),
    trigger: z.enum(TRIGGERS),
    conditions: z.record(z.string(), z.unknown()).default({}),
    isActive: z.boolean().default(true),
    actions: z
      .array(actionInputSchema)
      .min(1, 'Add at least one step')
      .max(MAX_ACTIONS, `At most ${MAX_ACTIONS} steps`),
  })
  .superRefine((value, issue) => {
    const conditions = conditionsSchemaFor(value.trigger).safeParse(value.conditions);
    if (!conditions.success) {
      issue.addIssue({ code: 'custom', message: 'Check the conditions', path: ['conditions'] });
    }
    value.actions.forEach((action, index) => {
      if (!ACTIONS_FOR[value.trigger].includes(action.type)) {
        issue.addIssue({
          code: 'custom',
          message: 'This step does not fit this trigger',
          path: ['actions', index, 'type'],
        });
      }
      const ownerless = !TRIGGER_HAS_OWNER[value.trigger];
      if (
        ownerless &&
        ((action.type === 'create_task' && action.config.assignTo === 'owner') ||
          (action.type === 'notify' && action.config.to === 'owner'))
      ) {
        issue.addIssue({
          code: 'custom',
          message: 'There is no owner to give this to: choose a person',
          path: ['actions', index, 'config'],
        });
      }
      if (action.type === 'wait' && index === value.actions.length - 1) {
        issue.addIssue({
          code: 'custom',
          message: 'Add what should happen after the wait',
          path: ['actions', index, 'config'],
        });
      }
    });
    const waited = value.actions.reduce(
      (days, action) =>
        action.type !== 'wait'
          ? days
          : days +
            (action.config.unit === 'days' ? action.config.amount : action.config.amount / 24),
      0,
    );
    if (waited > MAX_WAIT_DAYS) {
      issue.addIssue({
        code: 'custom',
        message: `The waits can add up to ${MAX_WAIT_DAYS} days at most`,
        path: ['actions'],
      });
    }
  })
  .transform((value) => ({
    ...value,
    conditions: conditionsSchemaFor(value.trigger).parse(value.conditions),
  }));
export type SaveAutomationInput = z.output<typeof saveAutomationSchema>;
/** A rule ready to look at and switch on, as MeroAI or a ready-made one hands it over. */
export type AutomationDraft = Omit<SaveAutomationInput, 'id' | 'isActive'>;

export const automationIdSchema = z.object({ id: z.uuid() });
export const setAutomationActiveSchema = z.object({ id: z.uuid(), isActive: z.boolean() });
export const approveEmailSchema = z.object({
  runId: z.uuid(),
  subject: text(200, 'Give the email a subject'),
  body: text(6000, 'Write the email'),
});
export const declineEmailSchema = z.object({ runId: z.uuid() });

export { ACTION_TYPES };
