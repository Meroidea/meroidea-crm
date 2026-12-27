import { describe, expect, it } from 'vitest';

import {
  ACTION_TYPES,
  ACTIONS_FOR,
  EMAIL_PLACEHOLDERS,
  fillEmail,
  PLACEHOLDERS,
  TIMED_TRIGGERS,
  TRIGGERS,
} from '@/modules/automations/catalog';
import { describeStep, describeTrigger, hourLabel } from '@/modules/automations/describe';
import { builderCatalogue, resolveAutomation } from '@/modules/automations/draft';
import { ALL_RECIPES, recipesFor } from '@/modules/automations/recipes';
import { conditionsMatch, runStatus, waitUntil } from '@/modules/automations/runner';
import { saveAutomationSchema } from '@/modules/automations/schemas';
import type { AutomationEditorOptions } from '@/modules/automations/types';

const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

const options: AutomationEditorOptions = {
  triggers: [...TRIGGERS],
  actions: [...ACTION_TYPES],
  pipelines: [
    {
      id: uuid(1),
      name: 'Sales',
      stages: [
        { id: uuid(2), name: 'Proposal', category: 'open', checklistCount: 0 },
        { id: uuid(3), name: 'Won', category: 'won', checklistCount: 0 },
      ],
    },
    {
      id: uuid(4),
      name: 'Repairs',
      stages: [{ id: uuid(5), name: 'Proposal', category: 'open', checklistCount: 0 }],
    },
  ],
  categories: [{ id: uuid(6), name: 'Dry goods' }],
  sources: [{ id: uuid(7), name: 'Website' }],
  members: [
    { userId: uuid(8), fullName: 'Sam Rivers' },
    { userId: uuid(9), fullName: 'Sam Brook' },
  ],
  roles: [{ id: uuid(1), name: 'Manager' }],
  hasReviewLink: false,
  labels: { opportunity: 'opportunity', contact: 'contact' },
};

const named = (trigger: string, steps: Record<string, unknown>[], more = {}) =>
  ({ name: 'Rule', trigger, steps, ...more }) as Parameters<typeof resolveAutomation>[0];
const tell = { type: 'notify', to: 'me', text: 'Look at {name}' };

describe('names become records, or a question', () => {
  it('finds a stage by name and asks which pipeline when two have it', () => {
    const won = resolveAutomation(
      named('opportunity.stage_changed', [tell], { stage: 'won' }),
      options,
    );
    expect(won).toMatchObject({
      kind: 'ready',
      draft: { conditions: { pipelineId: uuid(1), toStageId: uuid(3) } },
    });
    const both = resolveAutomation(
      named('opportunity.stage_changed', [tell], { stage: 'Proposal' }),
      options,
    );
    expect(both).toMatchObject({ kind: 'question', choices: ['Sales', 'Repairs'] });
    const none = resolveAutomation(
      named('opportunity.stage_changed', [tell], { stage: 'Shipped' }),
      options,
    );
    expect(none).toMatchObject({ kind: 'question' });
  });

  it('asks which person when a first name fits two', () => {
    const answer = resolveAutomation(
      named('invoice.paid', [{ type: 'notify', to: 'people', people: ['Sam'], text: 'Paid' }]),
      options,
    );
    expect(answer).toMatchObject({ kind: 'question', choices: ['Sam Rivers', 'Sam Brook'] });
  });

  it('asks how often when a schedule does not say', () => {
    expect(resolveAutomation(named('schedule', [{ type: 'send_summary' }]), options).kind).toBe(
      'question',
    );
  });

  it('keeps asking first unless told otherwise, and never invents an owner', () => {
    const answer = resolveAutomation(
      named('invoice.overdue', [
        { type: 'remind_invoice' },
        { type: 'create_task', to: 'owner', text: 'Call {name}' },
      ]),
      options,
    );
    expect(answer).toMatchObject({
      kind: 'ready',
      draft: {
        conditions: { days: 3 },
        actions: [{ config: { askFirst: true } }, { config: { assignTo: 'run_as' } }],
      },
    });
  });

  it('sends the model back for a step, word or trigger that cannot run', () => {
    const fix = (answer: ReturnType<typeof resolveAutomation>) => expect(answer.kind).toBe('fix');
    fix(resolveAutomation(named('invoice.paid', [{ type: 'draft_purchase_order' }]), options));
    fix(
      resolveAutomation(
        named('invoice.paid', [{ type: 'notify', to: 'me', text: '{amount} paid' }]),
        options,
      ),
    );
    fix(
      resolveAutomation(named('invoice.paid', [tell]), {
        ...options,
        triggers: ['quote.accepted'],
      }),
    );
    fix(resolveAutomation(named('invoice.paid', [tell, { type: 'wait' }]), options));
  });

  it('says so when there is no review page to link to', () => {
    const steps = [{ type: 'send_email', subject: 'Hi', body: 'Tell us: {review_link}' }];
    expect(resolveAutomation(named('invoice.paid', steps), options).kind).toBe('question');
    expect(
      resolveAutomation(named('invoice.paid', steps), { ...options, hasReviewLink: true }).kind,
    ).toBe('ready');
  });

  it('tells the model names, never ids', () => {
    expect(JSON.stringify(builderCatalogue(options))).not.toMatch(/[0-9]{8}-1111/);
  });
});

describe('plain English, written from the rule', () => {
  it('describes triggers as a person would say them', () => {
    const say = (trigger: Parameters<typeof describeTrigger>[0], conditions = {}) =>
      describeTrigger(trigger, conditions, options);
    expect(say('invoice.overdue', { days: 1 })).toBe('When an invoice is 1 day overdue');
    expect(say('opportunity.stage_changed', { toCategory: 'won' })).toBe(
      'When an opportunity is won',
    );
    expect(say('review.received', { maxRating: 3 })).toBe(
      'When a review of 3 stars or fewer comes in',
    );
    expect(say('schedule', { frequency: 'weekly', weekday: 1, hour: 8 })).toBe(
      'Every Monday at 8am',
    );
    expect(say('schedule', { frequency: 'monthly', dayOfMonth: 22, hour: 12 })).toBe(
      'On the 22nd of each month at midday',
    );
    expect(say('ticket.created', { priority: 'urgent' })).toBe(
      'When an urgent-priority support ticket arrives',
    );
    expect(hourLabel(17)).toBe('5pm');
  });

  it('shows a field as words, never braces', () => {
    const notify = {
      type: 'notify' as const,
      config: {
        to: 'run_as' as const,
        userIds: [],
        roleId: null,
        email: false,
        message: '{name} is late',
      },
    };
    expect(describeStep(notify, 'invoice.overdue', options).title).toBe(
      'Tell you: “[invoice] is late”',
    );
  });

  it('says whether an email waits for an OK', () => {
    const step = (askFirst: boolean) =>
      describeStep({ type: 'remind_invoice', config: { askFirst } }, 'invoice.overdue', options)
        .detail;
    expect(step(true)).toContain('Waits for your OK');
    expect(step(false)).toContain('Goes by itself');
  });
});

describe('ready-made automations', () => {
  it('are all valid, and use only words that can be filled in', () => {
    for (const { draft, key } of ALL_RECIPES) {
      expect(saveAutomationSchema.safeParse({ ...draft, isActive: true }).success, key).toBe(true);
      const allowed: string[] = [...PLACEHOLDERS[draft.trigger], ...EMAIL_PLACEHOLDERS];
      const used = JSON.stringify(draft.actions).match(/\{[a-z_]+\}/g) ?? [];
      expect(
        used.filter((field) => !allowed.includes(field)),
        key,
      ).toEqual([]);
    }
  });

  it('are offered only when everything they need is there', () => {
    const keys = recipesFor({
      triggers: ['invoice.overdue', 'invoice.paid'],
      actions: ['remind_invoice', 'send_email', 'wait'],
      hasReviewLink: false,
    }).map((recipe) => recipe.key);
    expect(keys).toEqual(['chase-invoices']);
  });
});

describe('waiting and what is allowed', () => {
  it('waits hours exactly and days until 9am there, across a clock change', () => {
    const now = new Date('2027-04-02T03:00:00Z');
    expect(waitUntil('Australia/Sydney', { amount: 3, unit: 'hours' }, now).toISOString()).toBe(
      '2027-04-02T06:00:00.000Z',
    );
    // Daylight saving ends on 4 April 2027: 9am is then 23:00 UTC, not 22:00.
    expect(waitUntil('Australia/Sydney', { amount: 1, unit: 'days' }, now).toISOString()).toBe(
      '2027-04-02T22:00:00.000Z',
    );
    expect(waitUntil('Australia/Sydney', { amount: 3, unit: 'days' }, now).toISOString()).toBe(
      '2027-04-04T23:00:00.000Z',
    );
  });

  it('refuses a wait at the end, too long a wait, and a task from a late task', () => {
    const ok = (trigger: string, actions: unknown[]) =>
      saveAutomationSchema.safeParse({ name: 'R', trigger, conditions: { days: 1 }, actions })
        .success;
    const wait = (amount: number) => ({ type: 'wait', config: { amount, unit: 'days' } });
    const notify = { type: 'notify', config: { to: 'run_as', message: 'Hi' } };
    expect(ok('invoice.overdue', [wait(2), notify])).toBe(true);
    expect(ok('invoice.overdue', [notify, wait(2)])).toBe(false);
    expect(ok('invoice.overdue', [wait(60), notify, wait(60), notify])).toBe(false);
    expect(ACTIONS_FOR['task.overdue']).not.toContain('create_task');
  });

  it('matches the new conditions', () => {
    expect(conditionsMatch('review.received', { maxRating: 3 }, { rating: 3 })).toBe(true);
    expect(conditionsMatch('review.received', { maxRating: 3 }, { rating: 4 })).toBe(false);
    expect(conditionsMatch('ticket.created', { priority: 'high' }, { priority: 'low' })).toBe(
      false,
    );
    expect(conditionsMatch('contact.created', { sourceId: uuid(7) }, { sourceId: null })).toBe(
      false,
    );
    for (const trigger of TIMED_TRIGGERS) {
      const conditions = trigger === 'schedule' ? { frequency: 'daily' } : { days: 1 };
      expect(conditionsMatch(trigger, conditions, {})).toBe(true);
    }
  });

  it('a wait does not count as something done', () => {
    const wait = { actionId: 'a', type: 'wait' as const, status: 'done' as const, message: '' };
    const failed = { ...wait, type: 'send_email' as const, status: 'failed' as const };
    expect(runStatus([wait, failed])).toBe('failed');
  });

  it('fills an email in one pass, so a name can never add a field', () => {
    const values = {
      name: 'quote Q-1',
      stage: null,
      firstName: '{review_link}',
      business: 'Harbour',
      myName: 'Robin',
      reviewLink: 'https://example.com/r/x',
    };
    expect(fillEmail('Hello {first_name}\n\n{name} {other}', values)).toBe(
      'Hello {review_link}\n\nquote Q-1 {other}',
    );
  });
});
