import { describe, expect, it } from 'vitest';

import { fillTemplate } from '@/modules/automations/catalog';
import { conditionsMatch, runStatus } from '@/modules/automations/runner';
import { saveAutomationSchema, stageChangedConditionsSchema } from '@/modules/automations/schemas';

const PIPELINE = '11111111-1111-4111-8111-111111111111';
const STAGE = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const PERSON = '44444444-4444-4444-8444-444444444444';

describe('conditionsMatch', () => {
  it('matches any stage change when the rule names nothing', () => {
    expect(conditionsMatch('opportunity.stage_changed', {}, { toStageId: STAGE })).toBe(true);
  });

  it('reads a saved rule again: null means any (a saved "won" rule once never matched)', () => {
    const saved = stageChangedConditionsSchema.parse({ toCategory: 'won' });
    expect(saved).toEqual({ pipelineId: null, toStageId: null, toCategory: 'won' });
    const stored = JSON.parse(JSON.stringify(saved)) as unknown;
    expect(conditionsMatch('opportunity.stage_changed', stored, { status: 'won' })).toBe(true);
    expect(conditionsMatch('opportunity.stage_changed', stored, { status: 'open' })).toBe(false);
  });

  it('checks the pipeline and the stage entered', () => {
    const conditions = { pipelineId: PIPELINE, toStageId: STAGE };
    const event = { pipelineId: PIPELINE, toStageId: STAGE, status: 'open' };
    expect(conditionsMatch('opportunity.stage_changed', conditions, event)).toBe(true);
    expect(
      conditionsMatch('opportunity.stage_changed', conditions, { ...event, toStageId: OTHER }),
    ).toBe(false);
    expect(
      conditionsMatch('opportunity.stage_changed', conditions, { ...event, pipelineId: OTHER }),
    ).toBe(false);
  });

  it('checks a quiet opportunity’s stage and a low item’s category', () => {
    expect(conditionsMatch('opportunity.stale', { stageId: STAGE }, { stageId: STAGE })).toBe(true);
    expect(conditionsMatch('opportunity.stale', { stageId: STAGE }, { stageId: OTHER })).toBe(
      false,
    );
    expect(
      conditionsMatch('inventory.low_stock', { categoryId: null }, { categoryId: OTHER }),
    ).toBe(true);
    expect(
      conditionsMatch('inventory.low_stock', { categoryId: STAGE }, { categoryId: OTHER }),
    ).toBe(false);
  });

  it('never matches conditions it cannot read', () => {
    expect(conditionsMatch('opportunity.stale', { stageId: 'not-an-id' }, { stageId: STAGE })).toBe(
      false,
    );
  });
});

describe('runStatus', () => {
  const step = (status: 'done' | 'failed' | 'skipped') => ({
    actionId: 'a',
    type: 'notify' as const,
    status,
    message: 'ok',
  });

  it('sums the steps up', () => {
    expect(runStatus([])).toBe('skipped');
    expect(runStatus([step('skipped'), step('skipped')])).toBe('skipped');
    expect(runStatus([step('done'), step('skipped')])).toBe('succeeded');
    expect(runStatus([step('done'), step('failed')])).toBe('partial');
    expect(runStatus([step('failed'), step('skipped')])).toBe('failed');
  });
});

describe('fillTemplate', () => {
  it('fills the record’s name and stage and leaves other braces alone', () => {
    expect(fillTemplate('Call {name} about {stage}', { name: 'Acme', stage: 'Proposal' })).toBe(
      'Call Acme about Proposal',
    );
    expect(fillTemplate('{name} is low {x}', { name: 'Flour' })).toBe('Flour is low {x}');
    expect(fillTemplate('Chase {name} ({stage})', { name: 'Acme', stage: null })).toBe(
      'Chase Acme ()',
    );
  });
});

describe('saveAutomationSchema', () => {
  const base = { name: 'Rule', isActive: true, conditions: {} };

  it('refuses a step that does not fit the trigger', () => {
    const parsed = saveAutomationSchema.safeParse({
      ...base,
      trigger: 'opportunity.stale',
      actions: [{ type: 'draft_purchase_order', config: {} }],
    });
    expect(parsed.success).toBe(false);
  });

  it('refuses giving a stock item’s task to its owner: items have none', () => {
    const parsed = saveAutomationSchema.safeParse({
      ...base,
      trigger: 'inventory.low_stock',
      actions: [
        { type: 'create_task', config: { title: 'Reorder', dueInDays: 1, assignTo: 'owner' } },
      ],
    });
    expect(parsed.success).toBe(false);
  });

  it('needs a person or role for notices that name one', () => {
    const notice = (config: Record<string, unknown>) =>
      saveAutomationSchema.safeParse({
        ...base,
        trigger: 'inventory.low_stock',
        actions: [{ type: 'notify', config: { message: 'Low', ...config } }],
      }).success;
    expect(notice({ to: 'users', userIds: [] })).toBe(false);
    expect(notice({ to: 'users', userIds: [PERSON] })).toBe(true);
    expect(notice({ to: 'role' })).toBe(false);
  });

  it('accepts a saved project step read back, with no due date', () => {
    const parsed = saveAutomationSchema.parse({
      ...base,
      trigger: 'opportunity.stage_changed',
      actions: [
        {
          type: 'create_project',
          config: { name: 'Deliver {name}', dueInDays: null, tasks: [], stageChecklist: true },
        },
      ],
    });
    expect(parsed.actions[0]).toMatchObject({ config: { dueInDays: null, stageChecklist: true } });
  });
});
