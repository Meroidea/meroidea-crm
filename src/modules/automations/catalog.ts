import type { FeatureKey } from '@/lib/features';

/**
 * What automations can listen for and do (ADR-114). Plain data, safe for the browser: the
 * Settings editor and the runner read the same lists.
 */

export const TRIGGERS = [
  'opportunity.stage_changed',
  'opportunity.stale',
  'inventory.low_stock',
] as const;
export type Trigger = (typeof TRIGGERS)[number];

export const ACTION_TYPES = [
  'create_task',
  'create_project',
  'notify',
  'draft_purchase_order',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** The feature each trigger watches; a rule whose feature is switched off never runs. */
export const TRIGGER_FEATURE: Record<Trigger, FeatureKey> = {
  'opportunity.stage_changed': 'opportunities',
  'opportunity.stale': 'opportunities',
  'inventory.low_stock': 'inventory',
};

/** What each step needs switched on for the business. */
export const ACTION_FEATURE: Record<ActionType, FeatureKey | null> = {
  create_task: 'tasks',
  create_project: 'projects',
  notify: null,
  draft_purchase_order: 'orders',
};

/** Which steps make sense after which trigger. */
export const ACTIONS_FOR: Record<Trigger, readonly ActionType[]> = {
  'opportunity.stage_changed': ['create_task', 'create_project', 'notify'],
  'opportunity.stale': ['create_task', 'notify'],
  'inventory.low_stock': ['draft_purchase_order', 'create_task', 'notify'],
};

/** Whether the trigger's record has an owner a step can be given to. */
export const TRIGGER_HAS_OWNER: Record<Trigger, boolean> = {
  'opportunity.stage_changed': true,
  'opportunity.stale': true,
  'inventory.low_stock': false,
};

export const MAX_ACTIONS = 10;
export const MAX_AUTOMATIONS = 50;
export const MAX_PROJECT_TASKS = 30;
export const MAX_NOTIFY_PEOPLE = 20;

/** The words a rule's text may use; filled from the record when the rule runs. */
export const PLACEHOLDERS: Record<Trigger, readonly string[]> = {
  'opportunity.stage_changed': ['{name}', '{stage}'],
  'opportunity.stale': ['{name}', '{stage}'],
  'inventory.low_stock': ['{name}'],
};

/** Replaces `{name}` and `{stage}`; anything else in braces is left as typed. */
export function fillTemplate(template: string, values: { name: string; stage?: string | null }) {
  return template
    .replaceAll('{name}', values.name)
    .replaceAll('{stage}', values.stage ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}
