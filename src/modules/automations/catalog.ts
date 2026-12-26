import type { FeatureKey } from '@/lib/features';
import type { PermissionKey } from '@/lib/permissions/catalog';

/**
 * What automations can listen for and do (ADR-114, ADR-148). Plain data, safe for the browser:
 * the editor, MeroAI's builder and the runner all read the same lists, so nothing can be offered
 * that cannot run.
 */

export const TRIGGERS = [
  'contact.created',
  'contact.birthday',
  'opportunity.stage_changed',
  'opportunity.stale',
  'quote.unanswered',
  'quote.accepted',
  'invoice.overdue',
  'invoice.paid',
  'task.overdue',
  'ticket.created',
  'review.received',
  'leave.requested',
  'inventory.low_stock',
  'schedule',
] as const;
export type Trigger = (typeof TRIGGERS)[number];

export const ACTION_TYPES = [
  'send_email',
  'remind_invoice',
  'create_task',
  'create_project',
  'notify',
  'send_summary',
  'draft_purchase_order',
  'wait',
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** The feature each trigger watches; a rule whose feature is switched off never runs. */
export const TRIGGER_FEATURE: Record<Trigger, FeatureKey> = {
  'contact.created': 'contacts',
  'contact.birthday': 'contacts',
  'opportunity.stage_changed': 'opportunities',
  'opportunity.stale': 'opportunities',
  'quote.unanswered': 'quotes',
  'quote.accepted': 'quotes',
  'invoice.overdue': 'invoices',
  'invoice.paid': 'invoices',
  'task.overdue': 'tasks',
  'ticket.created': 'helpdesk',
  'review.received': 'reviews',
  'leave.requested': 'timeoff',
  'inventory.low_stock': 'inventory',
  schedule: 'automations',
};

/** What the person it runs as must be allowed to see: a rule never tells more than they know. */
export const TRIGGER_PERMISSION: Record<Trigger, PermissionKey> = {
  'contact.created': 'contacts.view',
  'contact.birthday': 'contacts.view_sensitive',
  'opportunity.stage_changed': 'opportunities.view',
  'opportunity.stale': 'opportunities.view',
  'quote.unanswered': 'quotes.view',
  'quote.accepted': 'quotes.view',
  'invoice.overdue': 'invoices.manage',
  'invoice.paid': 'invoices.manage',
  'task.overdue': 'tasks.view',
  'ticket.created': 'tickets.work',
  'review.received': 'reviews.view',
  'leave.requested': 'timeoff.manage',
  'inventory.low_stock': 'inventory.view',
  schedule: 'automations.manage',
};

/** What each step needs switched on for the business. */
export const ACTION_FEATURE: Record<ActionType, FeatureKey | null> = {
  send_email: 'contacts',
  remind_invoice: 'invoices',
  create_task: 'tasks',
  create_project: 'projects',
  notify: null,
  send_summary: null,
  draft_purchase_order: 'orders',
  wait: null,
};

/** Which steps make sense after which trigger. */
export const ACTIONS_FOR: Record<Trigger, readonly ActionType[]> = {
  'contact.created': ['send_email', 'create_task', 'notify', 'wait'],
  'contact.birthday': ['send_email', 'create_task', 'notify'],
  'opportunity.stage_changed': ['send_email', 'create_task', 'create_project', 'notify', 'wait'],
  'opportunity.stale': ['send_email', 'create_task', 'notify', 'wait'],
  'quote.unanswered': ['send_email', 'create_task', 'notify', 'wait'],
  'quote.accepted': ['send_email', 'create_task', 'notify', 'wait'],
  'invoice.overdue': ['remind_invoice', 'create_task', 'notify', 'wait'],
  'invoice.paid': ['send_email', 'create_task', 'notify', 'wait'],
  // Never a task: it would fall due in turn and set the rule off again.
  'task.overdue': ['notify'],
  'ticket.created': ['create_task', 'notify'],
  'review.received': ['create_task', 'notify'],
  'leave.requested': ['create_task', 'notify'],
  'inventory.low_stock': ['draft_purchase_order', 'create_task', 'notify'],
  schedule: ['send_summary', 'create_task', 'notify'],
};

/** Whether the trigger's record has an owner a step can be given to. */
export const TRIGGER_HAS_OWNER: Record<Trigger, boolean> = {
  'contact.created': true,
  'contact.birthday': true,
  'opportunity.stage_changed': true,
  'opportunity.stale': true,
  'quote.unanswered': true,
  'quote.accepted': true,
  'invoice.overdue': false,
  'invoice.paid': false,
  'task.overdue': true,
  'ticket.created': false,
  'review.received': false,
  'leave.requested': false,
  'inventory.low_stock': false,
  schedule: false,
};

/** Found by the clock, not by a change; each rule gets its own events. */
export const TIMED_TRIGGERS: readonly Trigger[] = [
  'contact.birthday',
  'quote.unanswered',
  'invoice.overdue',
  'task.overdue',
  'schedule',
];

/** Triggers that count days, and the usual number. */
export const DAYS_TRIGGERS: Partial<Record<Trigger, number>> = {
  'quote.unanswered': 3,
  'invoice.overdue': 3,
  'task.overdue': 1,
};

export const MAX_ACTIONS = 10;
export const MAX_AUTOMATIONS = 50;
export const MAX_PROJECT_TASKS = 30;
export const MAX_NOTIFY_PEOPLE = 20;
export const MAX_WAIT_DAYS = 90;
/** An email nobody approved is dropped after this long: by then it would be out of date. */
export const APPROVAL_DAYS = 14;

/** The words a rule's text may use; filled from the record when the rule runs. */
export const PLACEHOLDERS: Record<Trigger, readonly string[]> = {
  'contact.created': ['{name}'],
  'contact.birthday': ['{name}'],
  'opportunity.stage_changed': ['{name}', '{stage}'],
  'opportunity.stale': ['{name}', '{stage}'],
  'quote.unanswered': ['{name}'],
  'quote.accepted': ['{name}'],
  'invoice.overdue': ['{name}'],
  'invoice.paid': ['{name}'],
  'task.overdue': ['{name}'],
  'ticket.created': ['{name}'],
  'review.received': ['{name}'],
  'leave.requested': ['{name}'],
  'inventory.low_stock': ['{name}'],
  schedule: [],
};

/** What an email to a customer may use as well. */
export const EMAIL_PLACEHOLDERS = [
  '{first_name}',
  '{business}',
  '{my_name}',
  '{review_link}',
] as const;

/** Replaces `{name}` and `{stage}`; anything else in braces is left as typed. */
export function fillTemplate(template: string, values: { name: string; stage?: string | null }) {
  return template
    .replaceAll('{name}', () => values.name)
    .replaceAll('{stage}', () => values.stage ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export type EmailValues = {
  name: string;
  stage: string | null;
  firstName: string;
  business: string;
  myName: string;
  reviewLink: string | null;
};

/** An email's words, line breaks kept. One pass, so a customer's name can never add a field. */
export function fillEmail(template: string, values: EmailValues): string {
  const map: Record<string, string> = {
    name: values.name,
    stage: values.stage ?? '',
    first_name: values.firstName,
    business: values.business,
    my_name: values.myName,
    review_link: values.reviewLink ?? '',
  };
  return template.replace(/\{([a-z_]+)\}/g, (whole, key: string) => map[key] ?? whole).trim();
}
