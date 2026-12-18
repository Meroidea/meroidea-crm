import { z } from 'zod';

import {
  ACTION_TYPES,
  ACTIONS_FOR,
  MAX_ACTIONS,
  MAX_NOTIFY_PEOPLE,
  MAX_PROJECT_TASKS,
  TRIGGER_HAS_OWNER,
  TRIGGERS,
  type Trigger,
} from './catalog';

/** Empty, null or missing all mean "any": a saved rule stores null and is parsed again. */
const optionalId = z
  .union([z.literal(''), z.uuid()])
  .nullish()
  .transform((value) => value || null);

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

export const notifyConfigSchema = z
  .object({
    to: z.enum(['owner', 'users', 'role']),
    userIds: z.array(z.uuid()).max(MAX_NOTIFY_PEOPLE).default([]),
    roleId: optionalId,
    message: text(200, 'What should the notice say?'),
    email: z.boolean().default(false),
  })
  .refine((value) => value.to !== 'users' || value.userIds.length > 0, {
    message: 'Choose at least one person',
    path: ['userIds'],
  })
  .refine((value) => value.to !== 'role' || value.roleId, {
    message: 'Choose a role',
    path: ['roleId'],
  });

export const draftOrderConfigSchema = z.object({});

export const actionInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_task'), config: createTaskConfigSchema }),
  z.object({ type: z.literal('create_project'), config: createProjectConfigSchema }),
  z.object({ type: z.literal('notify'), config: notifyConfigSchema }),
  z.object({ type: z.literal('draft_purchase_order'), config: draftOrderConfigSchema }),
]);
export type ActionInput = z.output<typeof actionInputSchema>;
export type CreateTaskConfig = z.output<typeof createTaskConfigSchema>;
export type CreateProjectConfig = z.output<typeof createProjectConfigSchema>;
export type NotifyConfig = z.output<typeof notifyConfigSchema>;

export const conditionsSchemaFor = (trigger: Trigger) =>
  trigger === 'inventory.low_stock'
    ? lowStockConditionsSchema
    : trigger === 'opportunity.stale'
      ? staleConditionsSchema
      : stageChangedConditionsSchema;

export type StageChangedConditions = z.output<typeof stageChangedConditionsSchema>;
export type StaleConditions = z.output<typeof staleConditionsSchema>;
export type LowStockConditions = z.output<typeof lowStockConditionsSchema>;
export type Conditions = StageChangedConditions | StaleConditions | LowStockConditions;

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
          message: 'A stock item has no owner: choose a person',
          path: ['actions', index, 'config'],
        });
      }
    });
  })
  .transform((value) => ({
    ...value,
    conditions: conditionsSchemaFor(value.trigger).parse(value.conditions) as Conditions,
  }));
export type SaveAutomationInput = z.output<typeof saveAutomationSchema>;

export const automationIdSchema = z.object({ id: z.uuid() });
export const setAutomationActiveSchema = z.object({ id: z.uuid(), isActive: z.boolean() });

export { ACTION_TYPES };
