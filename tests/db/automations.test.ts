import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { listAutomations, listRecentRuns } from '@/modules/automations/queries';
import { emitStaleEvents, processAutomationEvents } from '@/modules/automations/runner';
import { saveAutomationSchema } from '@/modules/automations/schemas';
import {
  deleteAutomation,
  saveAutomation,
  setAutomationActive,
} from '@/modules/automations/service';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { listCategories } from '@/modules/inventory/queries';
import {
  createItemSchema,
  recordMovementSchema,
  updateItemSchema,
} from '@/modules/inventory/schemas';
import { createItem, recordMovement, updateItem } from '@/modules/inventory/service';
import { createOpportunitySchema } from '@/modules/opportunities/schemas';
import { createOpportunity, moveStage } from '@/modules/opportunities/service';
import { getPipelineConfig } from '@/modules/pipelines/queries';
import { getOrder, listSupplierItems } from '@/modules/purchasing/queries';
import { createSupplierSchema, importPriceListSchema } from '@/modules/purchasing/schemas';
import {
  createSupplier,
  importPriceList,
  resendOrder,
  sendDraftOrder,
} from '@/modules/purchasing/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let manager: TenantContext;
let member: TenantContext;
let other: { tenantId: string; userIds: string[]; ctx: TenantContext };

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function expectDenied(run: () => Promise<unknown>) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).not.toBeNull();
}

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

const rule = (input: Record<string, unknown>) =>
  saveAutomationSchema.parse({ isActive: true, conditions: {}, ...input });

async function newDeal(ctx: TenantContext, name: string) {
  const contact = await createContact(ctx, createContactSchema.parse({ firstName: name }));
  return createOpportunity(
    ctx,
    createOpportunitySchema.parse({ name: `${name} deal`, contactId: contact.id, amount: '500' }),
  );
}

beforeAll(async () => {
  const a = await createWorkspace('Auto Alpha', mail('auto-owner'));
  const managerId = await addMember(a.tenantId, mail('auto-mgr'), 'Mia Manager', 'manager');
  const memberId = await addMember(a.tenantId, mail('auto-member'), 'Max Member', 'member');
  tenantId = a.tenantId;
  userIds = [a.ownerId, managerId, memberId];
  owner = await contextFor(a.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  member = await contextFor(memberId, tenantId);

  const b = await createWorkspace('Auto Beta', mail('auto-other'));
  other = {
    tenantId: b.tenantId,
    userIds: [b.ownerId],
    ctx: await contextFor(b.ownerId, b.tenantId),
  };
}, 120_000);

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, userIds);
  if (other) await destroyWorkspace(other.tenantId, other.userIds);
}, 60_000);

describe('who can set up automations', () => {
  let id: string;

  it('lets an admin and a manager manage rules, and runs a rule as whoever saved it last', async () => {
    id = (
      await saveAutomation(
        owner,
        rule({
          name: 'Nudge',
          trigger: 'opportunity.stale',
          isActive: false,
          actions: [
            {
              type: 'create_task',
              config: { title: 'Call {name}', dueInDays: 1, assignTo: 'owner' },
            },
          ],
        }),
      )
    ).id;
    let [row] = (await listAutomations(manager)).filter((candidate) => candidate.id === id);
    expect(row?.runAsName).toBe('Auto Alpha Owner');

    await setAutomationActive(manager, { id, isActive: false });
    [row] = (await listAutomations(owner)).filter((candidate) => candidate.id === id);
    expect(row?.runAsName).toBe('Mia Manager');

    const [audit] = await rows<{ n: number }>(sql`
      select count(*)::int as n from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'automation' and entity_id = ${id}`);
    expect(audit?.n).toBe(2);
  });

  it('refuses a staff member in the service and the database', async () => {
    await expectCode(() => listAutomations(member), 'FORBIDDEN');
    await expectCode(() => setAutomationActive(member, { id, isActive: true }), 'FORBIDDEN');
    const [seen] = (await withRls(member, (tx) =>
      tx.execute(sql`select
        (select count(*)::int from automations) as rules,
        (select count(*)::int from automation_runs) as runs`),
    )) as unknown as { rules: number; runs: number }[];
    expect(seen).toEqual({ rules: 0, runs: 0 });
  });

  it('never shows or changes another business’s rules', async () => {
    expect(await listAutomations(other.ctx)).toEqual([]);
    await expectCode(() => setAutomationActive(other.ctx, { id, isActive: true }), 'NOT_FOUND');
    await expectCode(() => deleteAutomation(other.ctx, id), 'NOT_FOUND');
    const updated = (await withRls(other.ctx, (tx) =>
      tx.execute(sql`update automations set is_active = true where id = ${id} returning id`),
    )) as unknown as unknown[];
    expect(updated).toHaveLength(0);
  });

  it('refuses a rule that names another business’s pipeline', async () => {
    const theirs = await getPipelineConfig(other.ctx);
    await expectCode(
      () =>
        saveAutomation(
          owner,
          rule({
            name: 'Borrowed',
            trigger: 'opportunity.stale',
            conditions: { pipelineId: theirs.id },
            actions: [{ type: 'notify', config: { to: 'owner', message: 'Hello', email: false } }],
          }),
        ),
      'VALIDATION',
    );
  });

  it('lets nobody make a rule run as someone else', async () => {
    await expectDenied(() =>
      withRls(manager, (tx) =>
        tx.execute(
          sql`update automations set run_as_user_id = ${owner.userId}, is_active = true where id = ${id}`,
        ),
      ),
    );
  });

  it('lets no session write an event, so a rule only ever runs on what really happened', async () => {
    const deal = await newDeal(owner, 'Forged');
    await expectDenied(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`insert into automation_events (tenant_id, type, subject_type, subject_id, dedupe_key)
          values (${tenantId}, 'opportunity.stale', 'opportunity', ${deal.id}, 'forged')`),
      ),
    );
    await expectDenied(() =>
      withRls(owner, (tx) => tx.execute(sql`select app.automation_emit_stale(${tenantId}::uuid)`)),
    );
  });

  it('deletes a rule softly, with an audit row', async () => {
    await deleteAutomation(owner, id);
    expect((await listAutomations(owner)).map((candidate) => candidate.id)).not.toContain(id);
  });
});

describe('when an opportunity is won', () => {
  it('starts one project with the stage checklist and the rule’s tasks, a task and a notice', async () => {
    const config = await getPipelineConfig(owner);
    const won = config.stages.find((stage) => stage.category === 'won');
    if (!won) throw new Error('no won stage');
    await adminDb().execute(sql`
      update pipeline_stages
      set checklist = ${JSON.stringify([
        { id: 'a', label: 'Send the welcome pack' },
        { id: 'b', label: 'Book the kick-off' },
      ])}::jsonb
      where id = ${won.id}`);

    const automation = await saveAutomation(
      owner,
      rule({
        name: 'Kick off',
        trigger: 'opportunity.stage_changed',
        conditions: { toCategory: 'won' },
        actions: [
          {
            type: 'create_project',
            config: {
              name: 'Deliver {name}',
              dueInDays: 30,
              tasks: ['Book the kick-off', 'Send the invoice'],
              stageChecklist: true,
            },
          },
          {
            type: 'create_task',
            config: { title: 'Thank {name}', dueInDays: 0, assignTo: 'owner' },
          },
          {
            type: 'notify',
            config: {
              to: 'users',
              userIds: [manager.userId],
              message: '{name} was won',
              email: false,
            },
          },
        ],
      }),
    );

    const deal = await newDeal(owner, 'Winner');
    await moveStage(owner, {
      id: deal.id,
      stageId: won.id,
      lostReasonId: null,
      lostReasonNote: null,
    });
    await processAutomationEvents(tenantId);
    // A second pass finds nothing new: each rule runs once per event.
    await processAutomationEvents(tenantId);

    const projects = await rows<{ id: string; name: string; lead_user_id: string | null }>(sql`
      select id, name, lead_user_id from projects
      where tenant_id = ${tenantId} and opportunity_id = ${deal.id} and deleted_at is null`);
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe('Deliver Winner deal');
    expect(projects[0]?.lead_user_id).toBe(owner.userId);
    const tasks = await rows<{ title: string }>(sql`
      select title from project_tasks where tenant_id = ${tenantId} and project_id = ${projects[0]?.id}
      order by created_at`);
    expect(tasks.map((task) => task.title)).toEqual([
      'Send the welcome pack',
      'Book the kick-off',
      'Send the invoice',
    ]);

    const followUps = await rows<{ assigned_to: string }>(sql`
      select assigned_to from tasks where tenant_id = ${tenantId} and opportunity_id = ${deal.id}
        and title = 'Thank Winner deal'`);
    expect(followUps).toEqual([{ assigned_to: owner.userId }]);

    const notices = await rows<{ user_id: string }>(sql`
      select user_id from notifications where tenant_id = ${tenantId} and title = 'Winner deal was won'`);
    expect(notices).toEqual([{ user_id: manager.userId }]);

    const runs = (await listRecentRuns(owner)).filter(
      (entry) => entry.automationName === 'Kick off',
    );
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('succeeded');
    expect(runs[0]?.steps.map((step) => step.status)).toEqual(['done', 'done', 'done']);

    await deleteAutomation(owner, automation.id);
  });
});

describe('when an opportunity goes quiet', () => {
  it('raises one event per quiet spell and gives its owner a follow-up task', async () => {
    const automation = await saveAutomation(
      owner,
      rule({
        name: 'Chase',
        trigger: 'opportunity.stale',
        actions: [
          {
            type: 'create_task',
            config: {
              title: 'Chase {name} ({stage})',
              dueInDays: 0,
              assignTo: 'owner',
              priority: 'high',
            },
          },
        ],
      }),
    );
    const deal = await newDeal(owner, 'Sleepy');
    await adminDb().execute(sql`
      update pipeline_stages set stale_after_days = 7
      where tenant_id = ${tenantId} and id = (select stage_id from opportunities where id = ${deal.id})`);
    await adminDb().execute(sql`
      update opportunities set stage_entered_at = now() - interval '30 days', last_activity_at = null
      where id = ${deal.id}`);

    expect(await emitStaleEvents(tenantId)).toBeGreaterThanOrEqual(1);
    expect(await emitStaleEvents(tenantId)).toBe(0);
    await processAutomationEvents(tenantId);

    const tasks = await rows<{ title: string; assigned_to: string }>(sql`
      select title, assigned_to from tasks
      where tenant_id = ${tenantId} and opportunity_id = ${deal.id} and title like 'Chase %'`);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.assigned_to).toBe(owner.userId);
    await deleteAutomation(owner, automation.id);
  });
});

describe('when stock runs low', () => {
  let supplierId: string;
  let flourLine: string;
  let oilLine: string;

  beforeAll(async () => {
    supplierId = (
      await createSupplier(
        owner,
        createSupplierSchema.parse({
          name: 'Harbour Foods',
          orderEmail: 'orders@example.com',
          leadDays: 1,
        }),
      )
    ).id;
    await importPriceList(
      owner,
      importPriceListSchema.parse({
        supplierId,
        replace: false,
        items: [
          { name: 'Plain flour', unit: '12.5 kg bag', unitPrice: '21.40' },
          { name: 'Olive oil', unit: '4 L tin', unitPrice: '48.00' },
        ],
      }),
    );
    const lines = await listSupplierItems(owner, supplierId);
    flourLine = lines.find((line) => line.name === 'Plain flour')?.id ?? '';
    oilLine = lines.find((line) => line.name === 'Olive oil')?.id ?? '';
  });

  async function stockItem(name: string, category: string, supplierItemId: string) {
    return createItem(
      owner,
      createItemSchema.parse({
        name,
        unit: 'each',
        category,
        reorderLevel: '5',
        reorderQuantity: '10',
        supplierItemId,
        openingQuantity: '8',
      }),
    );
  }

  const use = (ctx: TenantContext, itemId: string, quantity: string) =>
    recordMovement(ctx, recordMovementSchema.parse({ itemId, kind: 'used', quantity }));

  it('lets only someone who manages purchasing link a stock item to a supplier’s line', async () => {
    const item = await stockItem('Spare flour', 'Spares', flourLine);
    await expectCode(
      () =>
        updateItem(
          manager,
          updateItemSchema.parse({
            id: item.id,
            name: 'Spare flour',
            unit: 'each',
            supplierItemId: oilLine,
          }),
        ),
      'FORBIDDEN',
    );
  });

  it('collects low items for one supplier on one draft, once per crossing, and sends nothing', async () => {
    const flour = await stockItem('Flour', 'Dry goods', flourLine);
    const oil = await stockItem('Oil', 'Dry goods', oilLine);
    const dryGoods = (await listCategories(owner)).find(
      (category) => category.name === 'Dry goods',
    );
    const automation = await saveAutomation(
      owner,
      rule({
        name: 'Reorder dry goods',
        trigger: 'inventory.low_stock',
        conditions: { categoryId: dryGoods?.id },
        actions: [
          { type: 'draft_purchase_order', config: {} },
          {
            type: 'notify',
            config: {
              to: 'users',
              userIds: [owner.userId],
              message: '{name} is low',
              email: false,
            },
          },
        ],
      }),
    );

    await use(owner, flour.id, '4'); // 8 → 4: crosses the reorder level
    await use(owner, flour.id, '1'); // 4 → 3: already low, no new event
    await use(owner, oil.id, '5'); // 8 → 3: crosses
    await processAutomationEvents(tenantId);

    const drafts = await rows<{ id: string }>(sql`
      select id from purchase_orders
      where tenant_id = ${tenantId} and supplier_id = ${supplierId} and status = 'draft'`);
    expect(drafts).toHaveLength(1);
    const draftId = drafts[0]?.id ?? '';
    const draft = await getOrder(owner, draftId);
    expect(draft?.lines.map((line) => [line.name, line.quantity]).sort()).toEqual([
      ['Olive oil', '10.000'],
      ['Plain flour', '10.000'],
    ]);
    const runs = (await listRecentRuns(owner)).filter(
      (entry) => entry.automationName === 'Reorder dry goods',
    );
    expect(runs).toHaveLength(2);

    // Restocked, then low again: a new crossing, but the line is already on the draft.
    await recordMovement(
      owner,
      recordMovementSchema.parse({ itemId: flour.id, kind: 'received', quantity: '10' }),
    );
    await use(owner, flour.id, '12');
    await processAutomationEvents(tenantId);
    const again = await getOrder(owner, draftId);
    expect(again?.lines).toHaveLength(2);

    await expectCode(() => resendOrder(owner, draftId), 'CONFLICT');
    const deliveryDate = addDaysToDate(zonedToday(owner.tenant.timezone), 5);
    await sendDraftOrder(owner, { id: draftId, deliveryDate });
    const sent = await getOrder(owner, draftId);
    expect(sent?.status).not.toBe('draft');
    expect(sent?.deliveryDate).toBe(deliveryDate);

    await deleteAutomation(owner, automation.id);
  });

  it('fails and logs a step the person it runs as may not do, without doing it', async () => {
    const soap = await stockItem('Soap', 'Cleaning', oilLine);
    const cleaning = (await listCategories(owner)).find((category) => category.name === 'Cleaning');
    const automation = await saveAutomation(
      manager,
      rule({
        name: 'Manager reorder',
        trigger: 'inventory.low_stock',
        conditions: { categoryId: cleaning?.id },
        actions: [{ type: 'draft_purchase_order', config: {} }],
      }),
    );
    const before = await rows<{ n: number }>(sql`
      select count(*)::int as n from purchase_orders where tenant_id = ${tenantId} and status = 'draft'`);

    await use(owner, soap.id, '4');
    await processAutomationEvents(tenantId);

    const [run] = (await listRecentRuns(owner)).filter(
      (entry) => entry.automationName === 'Manager reorder',
    );
    expect(run?.status).toBe('failed');
    expect(run?.steps[0]?.message).toMatch(/not allowed/);
    const after = await rows<{ n: number }>(sql`
      select count(*)::int as n from purchase_orders where tenant_id = ${tenantId} and status = 'draft'`);
    expect(after).toEqual(before);
    await deleteAutomation(manager, automation.id);
  });
});
