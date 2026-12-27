import { ACTIONS_FOR, type Trigger } from './catalog';
import type { AutomationDraft } from './schemas';
import type { AutomationEditorOptions } from './types';

/**
 * Ready-made automations (ADR-148): one click to look at, one more to switch on. They work without
 * MeroAI, and show people new to this what is possible. Industry-neutral, as all core text is.
 */

export type Recipe = {
  key: string;
  title: string;
  saves: string;
  draft: AutomationDraft;
};

const ask = { askFirst: true };
const sign = '\n\nKind regards,\n{my_name}\n{business}';

const RECIPES: (Recipe & { needsReviewLink?: boolean })[] = [
  {
    key: 'chase-invoices',
    title: 'Chase overdue invoices',
    saves: 'A polite reminder at 3 days, and a firmer one two weeks later if it’s still unpaid.',
    draft: {
      name: 'Chase overdue invoices',
      trigger: 'invoice.overdue',
      conditions: { days: 3 },
      actions: [
        { type: 'remind_invoice', config: ask },
        { type: 'wait', config: { amount: 14, unit: 'days' } },
        { type: 'remind_invoice', config: ask },
      ],
    },
  },
  {
    key: 'follow-up-quotes',
    title: 'Follow up quotes',
    saves: 'A friendly nudge when a customer hasn’t answered after 3 days.',
    draft: {
      name: 'Follow up quotes',
      trigger: 'quote.unanswered',
      conditions: { days: 3 },
      actions: [
        {
          type: 'send_email',
          config: {
            subject: 'Any questions about your quote?',
            body: `Hello {first_name},\n\nI wanted to check you received {name}. If anything is unclear, or you would like something changed, just reply and I will sort it out.${sign}`,
            marketing: false,
            askFirst: true,
          },
        },
      ],
    },
  },
  {
    key: 'welcome-enquiries',
    title: 'Answer new enquiries fast',
    saves: 'Thanks each new person straight away and gives you a task to call them.',
    draft: {
      name: 'Answer new enquiries',
      trigger: 'contact.created',
      conditions: { sourceId: null },
      actions: [
        {
          type: 'create_task',
          config: {
            title: 'Call {name}',
            dueInDays: 1,
            assignTo: 'run_as',
            userId: null,
            priority: 'high',
          },
        },
        {
          type: 'send_email',
          config: {
            subject: 'Thanks for getting in touch with {business}',
            body: `Hello {first_name},\n\nThank you for getting in touch. We have your details, and someone will contact you shortly.${sign}`,
            marketing: false,
            askFirst: true,
          },
        },
      ],
    },
  },
  {
    key: 'ask-for-reviews',
    title: 'Ask happy customers for a review',
    saves: 'Two days after an invoice is paid, asks how you did.',
    needsReviewLink: true,
    draft: {
      name: 'Ask for a review after payment',
      trigger: 'invoice.paid',
      conditions: {},
      actions: [
        { type: 'wait', config: { amount: 2, unit: 'days' } },
        {
          type: 'send_email',
          config: {
            subject: 'How did we do?',
            body: `Hello {first_name},\n\nThank you for choosing {business}. Would you take a minute to tell us how we did? It helps us a lot.\n\n{review_link}${sign}`,
            marketing: true,
            askFirst: true,
          },
        },
      ],
    },
  },
  {
    key: 'monday-summary',
    title: 'Start Monday with a summary',
    saves: 'What’s overdue, owed, waiting and running low, every Monday at 8am.',
    draft: {
      name: 'Monday summary',
      trigger: 'schedule',
      conditions: { frequency: 'weekly', weekday: 1, dayOfMonth: 1, hour: 8 },
      actions: [
        {
          type: 'send_summary',
          config: { to: 'run_as', userIds: [], roleId: null, email: true },
        },
      ],
    },
  },
  {
    key: 'reorder-stock',
    title: 'Reorder before you run out',
    saves: 'Low items go on a draft order for their supplier, ready for you to check.',
    draft: {
      name: 'Reorder low stock',
      trigger: 'inventory.low_stock',
      conditions: { categoryId: null },
      actions: [
        { type: 'draft_purchase_order', config: {} },
        {
          type: 'notify',
          config: {
            to: 'run_as',
            userIds: [],
            roleId: null,
            message: '{name} is running low',
            email: false,
          },
        },
      ],
    },
  },
  {
    key: 'unhappy-customers',
    title: 'Catch unhappy customers',
    saves: 'Tells you about any review of 3 stars or fewer, with a task to put it right.',
    draft: {
      name: 'Put bad reviews right',
      trigger: 'review.received',
      conditions: { minRating: null, maxRating: 3 },
      actions: [
        {
          type: 'notify',
          config: { to: 'run_as', userIds: [], roleId: null, message: '{name}', email: true },
        },
        {
          type: 'create_task',
          config: {
            title: 'Put it right: {name}',
            dueInDays: 1,
            assignTo: 'run_as',
            userId: null,
            priority: 'high',
          },
        },
      ],
    },
  },
  {
    key: 'late-tasks',
    title: 'Nudge late tasks',
    saves: 'Reminds whoever has a task the day after it was due.',
    draft: {
      name: 'Nudge late tasks',
      trigger: 'task.overdue',
      conditions: { days: 1 },
      actions: [
        {
          type: 'notify',
          config: {
            to: 'owner',
            userIds: [],
            roleId: null,
            message: 'Still to do: {name}',
            email: false,
          },
        },
      ],
    },
  },
  {
    key: 'won-work',
    title: 'Start won work properly',
    saves: 'Opens a project with its first tasks the moment you win.',
    draft: {
      name: 'Start won work',
      trigger: 'opportunity.stage_changed',
      conditions: { pipelineId: null, toStageId: null, toCategory: 'won' },
      actions: [
        {
          type: 'create_project',
          config: {
            name: 'Deliver {name}',
            dueInDays: null,
            tasks: ['Welcome the customer', 'Agree the dates', 'Send the first invoice'],
            stageChecklist: true,
          },
        },
      ],
    },
  },
];

/** Those this business and person can run as they stand, in order of how much they tend to save. */
export function recipesFor(
  options: Pick<AutomationEditorOptions, 'triggers' | 'actions' | 'hasReviewLink'>,
): Recipe[] {
  return RECIPES.filter(
    ({ draft, needsReviewLink }) =>
      options.triggers.includes(draft.trigger) &&
      draft.actions.every(
        (action) =>
          options.actions.includes(action.type) &&
          (ACTIONS_FOR[draft.trigger as Trigger] as readonly string[]).includes(action.type),
      ) &&
      (!needsReviewLink || options.hasReviewLink),
  ).map(({ key, title, saves, draft }) => ({ key, title, saves, draft }));
}

export const ALL_RECIPES: readonly Recipe[] = RECIPES;
