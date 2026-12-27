import type { ActionType, Trigger } from './catalog';
import type { ActionInput, Conditions } from './schemas';
import type { AutomationEditorOptions } from './types';

/**
 * A rule in plain English (ADR-148). Written by code from what will actually run, never by the
 * model, so what a person agrees to is exactly what happens. Pure, so it is unit tested.
 */

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
export const weekdayName = (day: number) => WEEKDAYS[day - 1] ?? 'Monday';

export function hourLabel(hour: number): string {
  if (hour === 12) return 'midday';
  return hour < 12 ? `${hour}am` : `${hour - 12}pm`;
}

const ordinal = (n: number) => {
  const tail = n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${tail}`;
};
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const a = (word: string) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
const list = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** The short name of a trigger, for choosing one. */
export function triggerLabel(trigger: Trigger, labels: AutomationEditorOptions['labels']): string {
  const deal = labels.opportunity;
  return {
    'contact.created': `A new ${labels.contact} is added`,
    'contact.birthday': `It’s a ${labels.contact}’s birthday`,
    'opportunity.stage_changed': `${capital(a(deal))} moves to a stage`,
    'opportunity.stale': `${capital(a(deal))} goes quiet`,
    'quote.unanswered': 'A quote hasn’t been answered',
    'quote.accepted': 'A quote is accepted',
    'invoice.overdue': 'An invoice is overdue',
    'invoice.paid': 'An invoice is paid',
    'task.overdue': 'A task is overdue',
    'ticket.created': 'A support ticket arrives',
    'review.received': 'A review comes in',
    'leave.requested': 'Someone asks for leave',
    'inventory.low_stock': 'Stock runs low',
    schedule: 'At a set time',
  }[trigger];
}

export const ACTION_LABELS: Record<ActionType, string> = {
  send_email: 'Email the customer',
  remind_invoice: 'Send a payment reminder',
  create_task: 'Create a task',
  create_project: 'Start a project',
  notify: 'Notify people',
  send_summary: 'Send a business summary',
  draft_purchase_order: 'Draft a purchase order',
  wait: 'Wait',
};

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** “When an invoice is 3 days overdue” */
export function describeTrigger(
  trigger: Trigger,
  c: Conditions,
  options: Pick<AutomationEditorOptions, 'pipelines' | 'categories' | 'sources' | 'labels'>,
): string {
  const deal = a(options.labels.opportunity);
  const pipeline = options.pipelines.find((candidate) => candidate.id === c.pipelineId);
  const within = pipeline && options.pipelines.length > 1 ? ` in ${pipeline.name}` : '';
  const stageName = (id: string | null | undefined) =>
    pipeline?.stages.find((stage) => stage.id === id)?.name ?? 'a stage that no longer exists';

  switch (trigger) {
    case 'contact.created': {
      const source = options.sources.find((candidate) => candidate.id === c.sourceId)?.name;
      return `When a new ${options.labels.contact} is added${c.sourceId ? ` from ${source ?? 'a source that no longer exists'}` : ''}`;
    }
    case 'contact.birthday':
      return `On ${a(options.labels.contact)}’s birthday`;
    case 'opportunity.stage_changed':
      if (c.toStageId) return `When ${deal} moves to ${stageName(c.toStageId)}${within}`;
      if (c.toCategory === 'won' || c.toCategory === 'lost')
        return `When ${deal} is ${c.toCategory}${within}`;
      return `When ${deal} moves to ${c.toCategory === 'open' ? 'any open' : 'any'} stage${within}`;
    case 'opportunity.stale':
      return `When ${deal}${c.stageId ? ` in ${stageName(c.stageId)}` : within} goes quiet`;
    case 'quote.unanswered':
      return `When a quote hasn’t been answered after ${days(c.days ?? 1)}`;
    case 'quote.accepted':
      return 'When a customer accepts a quote';
    case 'invoice.overdue':
      return `When an invoice is ${days(c.days ?? 1)} overdue`;
    case 'invoice.paid':
      return 'When an invoice is paid in full';
    case 'task.overdue':
      return `When a task is ${days(c.days ?? 1)} overdue`;
    case 'ticket.created':
      return `When ${c.priority ? a(`${c.priority}-priority`) : 'a'} support ticket arrives`;
    case 'review.received': {
      const low = c.minRating ?? 1;
      const high = c.maxRating ?? 5;
      const stars =
        low === 1 && high === 5
          ? ''
          : low === high
            ? ` of ${low} star${low === 1 ? '' : 's'}`
            : low === 1
              ? ` of ${high} stars or fewer`
              : high === 5
                ? ` of ${low} stars or more`
                : ` of ${low} to ${high} stars`;
      return `When a review${stars} comes in`;
    }
    case 'leave.requested':
      return 'When someone asks for leave';
    case 'inventory.low_stock': {
      const category = options.categories.find((candidate) => candidate.id === c.categoryId)?.name;
      return `When stock${c.categoryId ? ` in ${category ?? 'a category that no longer exists'}` : ''} drops to its reorder level`;
    }
    case 'schedule': {
      const at = `at ${hourLabel(c.hour ?? 8)}`;
      if (c.frequency === 'weekly') return `Every ${weekdayName(c.weekday ?? 1)} ${at}`;
      if (c.frequency === 'monthly')
        return `On the ${ordinal(c.dayOfMonth ?? 1)} of each month ${at}`;
      return `${c.frequency === 'weekdays' ? 'Every weekday' : 'Every day'} ${at}`;
    }
  }
}

const NAMED: Record<Trigger, string> = {
  'contact.created': 'their name',
  'contact.birthday': 'their name',
  'opportunity.stage_changed': 'its name',
  'opportunity.stale': 'its name',
  'quote.unanswered': 'quote',
  'quote.accepted': 'quote',
  'invoice.overdue': 'invoice',
  'invoice.paid': 'invoice',
  'task.overdue': 'task',
  'ticket.created': 'ticket',
  'review.received': 'review',
  'leave.requested': 'who and when',
  'inventory.low_stock': 'item',
  schedule: 'name',
};

/** A rule's text with its {fields} as words: “Hello [first name]”, not “Hello {first_name}”. */
export function readable(text: string, trigger: Trigger): string {
  const words: Record<string, string> = {
    name: NAMED[trigger],
    stage: 'stage',
    first_name: 'first name',
    business: 'your business',
    my_name: 'your name',
    review_link: 'review link',
  };
  return text.replace(/\{([a-z_]+)\}/g, (whole, key: string) =>
    words[key] ? `[${words[key]}]` : whole,
  );
}

/** One step: what it does, and anything worth knowing before agreeing to it. */
export function describeStep(
  action: ActionInput,
  trigger: Trigger,
  options: Pick<AutomationEditorOptions, 'members' | 'roles' | 'labels'>,
  runAs = 'you',
): { title: string; detail: string | null } {
  const person = (id: string | null) =>
    options.members.find((member) => member.userId === id)?.fullName ?? 'someone who has left';
  const people = (config: { to: string; userIds: string[]; roleId: string | null }) =>
    config.to === 'owner'
      ? 'whoever looks after it'
      : config.to === 'run_as'
        ? runAs
        : config.to === 'role'
          ? `everyone with the ${options.roles.find((role) => role.id === config.roleId)?.name ?? 'removed'} role`
          : list(config.userIds.map(person));

  switch (action.type) {
    case 'send_email':
      return {
        title: `Email the customer: “${readable(action.config.subject, trigger)}”`,
        detail: [
          action.config.askFirst ? 'Waits for your OK before each one goes.' : 'Goes by itself.',
          ...(action.config.marketing ? ['Only to people who agreed to marketing emails.'] : []),
        ].join(' '),
      };
    case 'remind_invoice':
      return {
        title: 'Email the customer a payment reminder',
        detail: `The amount and dates come from the invoice, and the tone gets firmer the later it is. ${
          action.config.askFirst ? 'Waits for your OK before each one goes.' : 'Goes by itself.'
        }`,
      };
    case 'create_task': {
      const who =
        action.config.assignTo === 'owner'
          ? 'whoever looks after it'
          : action.config.assignTo === 'run_as'
            ? runAs
            : person(action.config.userId);
      const due = action.config.dueInDays;
      return {
        title: `Create a task for ${who}: “${readable(action.config.title, trigger)}”`,
        detail: `Due ${due === 0 ? 'the same day' : due === 1 ? 'the next day' : `${days(due)} later`}${
          action.config.priority === 'normal' ? '' : `, ${action.config.priority} priority`
        }.`,
      };
    }
    case 'create_project': {
      const count = action.config.tasks.length;
      return {
        title: `Start a project: “${readable(action.config.name, trigger)}”`,
        detail:
          [
            ...(count ? [`With ${count} task${count === 1 ? '' : 's'}.`] : []),
            ...(action.config.stageChecklist ? ['Adds the stage’s checklist as tasks.'] : []),
          ].join(' ') || null,
      };
    }
    case 'notify':
      return {
        title: `Tell ${people(action.config)}: “${readable(action.config.message, trigger)}”`,
        detail: action.config.email ? 'In Meroidea and by email.' : null,
      };
    case 'send_summary':
      return {
        title: `Send ${people(action.config)} a summary of what needs attention`,
        detail: `Overdue tasks, money owed, waiting quotes, low stock and more. Each person sees only what they have access to.${
          action.config.email ? ' An email tells them it’s ready.' : ''
        }`,
      };
    case 'draft_purchase_order':
      return {
        title: 'Add it to a draft order for its supplier',
        detail: 'Nothing is sent until someone checks the draft in Orders.',
      };
    case 'wait':
      return {
        title: `Wait ${
          action.config.unit === 'days'
            ? days(action.config.amount)
            : `${action.config.amount} hour${action.config.amount === 1 ? '' : 's'}`
        }`,
        detail: null,
      };
  }
}
