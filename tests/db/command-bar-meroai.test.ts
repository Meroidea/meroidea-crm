import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { approveStageMove, approveTaskDraft } from '@/modules/ai/service';
import { matchMember, type ToolContext, type ToolResult } from '@/modules/ai/tools/shared';
import { matchStage, moveOpportunityStageTool } from '@/modules/ai/tools/stage';
import { createTaskTool, reviewTasksTool } from '@/modules/ai/tools/tasks';
import type { StageMoveArtifact, TaskDraftArtifact, TaskReviewArtifact } from '@/modules/ai/types';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { searchStaffOptions } from '@/modules/hiring/staff-queries';
import { createOpportunitySchema, moveStageSchema } from '@/modules/opportunities/schemas';
import { createOpportunity } from '@/modules/opportunities/service';
import type { Stage } from '@/modules/pipelines/queries';
import { searchEverything } from '@/modules/search/queries';
import { commandSearchSchema } from '@/modules/search/schemas';
import { createTaskSchema } from '@/modules/tasks/schemas';
import { createTask } from '@/modules/tasks/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Phase 2 (ADR-115): the command bar's search and MeroAI's task and stage tools, against the
// real database. What matters here is what each person can find, prepare and approve: a search
// or a tool must never reach past the person's permissions, record scope or business.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const toolContext = (ctx: TenantContext): ToolContext => ({
  ctx,
  today: zonedToday(ctx.tenant.timezone),
  attachment: null,
  rosterDate: null,
});

function artifactOf<T>(result: ToolResult): T {
  if (result.kind !== 'artifact') {
    throw new Error(`Expected a preview, got feedback: ${JSON.stringify(result.data)}`);
  }
  return result.artifact as T;
}

const ids = (groups: Awaited<ReturnType<typeof searchEverything>>, key: string) =>
  groups.find((group) => group.key === key)?.hits.map((hit) => hit.id) ?? [];

let alphaTenant: string;
let betaTenant: string;
const alphaUsers: string[] = [];
const betaUsers: string[] = [];
let owner: TenantContext;
let manager: TenantContext;
let mia: TenantContext;
let max: TenantContext;
let betaOwner: TenantContext;
let miaId: string;
let ownersContact: string;
let maxsContact: string;
let ownersDeal: string;
let maxsDeal: string;
let betaContact: string;
let betaDeal: string;
let ownersTask: string;
let maxsTask: string;
let employeeId: string;

beforeAll(async () => {
  const a = await createWorkspace('Quokka Alpha', mail('cb-alpha-owner'));
  alphaTenant = a.tenantId;
  const managerId = await addMember(alphaTenant, mail('cb-mona'), 'Mona Manager', 'manager');
  miaId = await addMember(alphaTenant, mail('cb-mia'), 'Mia Member', 'member');
  const maxId = await addMember(alphaTenant, mail('cb-max'), 'Max Member', 'member');
  alphaUsers.push(a.ownerId, managerId, miaId, maxId);
  owner = await contextFor(a.ownerId, alphaTenant);
  manager = await contextFor(managerId, alphaTenant);
  mia = await contextFor(miaId, alphaTenant);
  max = await contextFor(maxId, alphaTenant);

  const b = await createWorkspace('Quokka Beta', mail('cb-beta-owner'));
  betaTenant = b.tenantId;
  betaUsers.push(b.ownerId);
  betaOwner = await contextFor(b.ownerId, betaTenant);

  ownersContact = (
    await createContact(
      owner,
      createContactSchema.parse({ firstName: 'Quokka', lastName: 'Owned', email: mail('q-own') }),
    )
  ).id;
  maxsContact = (
    await createContact(
      max,
      createContactSchema.parse({ firstName: 'Quokka', lastName: 'Maxwell' }),
    )
  ).id;
  betaContact = (
    await createContact(
      betaOwner,
      createContactSchema.parse({ firstName: 'Quokka', lastName: 'Beta' }),
    )
  ).id;

  ownersDeal = (
    await createOpportunity(
      owner,
      createOpportunitySchema.parse({ name: 'Quokka fit-out', contactId: ownersContact }),
    )
  ).id;
  maxsDeal = (
    await createOpportunity(
      max,
      createOpportunitySchema.parse({ name: 'Quokka max deal', contactId: maxsContact }),
    )
  ).id;
  betaDeal = (
    await createOpportunity(
      betaOwner,
      createOpportunitySchema.parse({ name: 'Quokka beta deal', contactId: betaContact }),
    )
  ).id;

  const today = zonedToday(owner.tenant.timezone);
  ownersTask = (
    await createTask(
      owner,
      createTaskSchema.parse({
        title: 'Quokka quote',
        priority: 'high',
        dueDate: addDaysToDate(today, -3),
        opportunityId: ownersDeal,
      }),
    )
  ).id;
  maxsTask = (
    await createTask(
      max,
      createTaskSchema.parse({ title: 'Quokka call', dueDate: addDaysToDate(today, -1) }),
    )
  ).id;

  const [employee] = await rows<{ id: string }>(sql`
    insert into employees (tenant_id, first_name, last_name, email)
    values (${alphaTenant}, 'Quokka', 'Crew', ${mail('q-crew')}) returning id`);
  employeeId = employee!.id;
}, 120_000);

afterAll(async () => {
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('the command bar finds only what the person may open', () => {
  it('finds every kind of record for an admin, and never another business’s', async () => {
    const groups = await searchEverything(owner, { q: 'quokka' });
    expect(ids(groups, 'contacts')).toEqual(expect.arrayContaining([ownersContact, maxsContact]));
    expect(ids(groups, 'opportunities')).toEqual(expect.arrayContaining([ownersDeal, maxsDeal]));
    expect(ids(groups, 'tasks')).toEqual(expect.arrayContaining([ownersTask, maxsTask]));
    expect(ids(groups, 'staff')).toEqual([employeeId]);
    const everything = groups.flatMap((group) => group.hits.map((hit) => hit.id));
    expect(everything).not.toContain(betaContact);
    expect(everything).not.toContain(betaDeal);
  });

  it('never shows a contact’s email address, and never puts a task’s words in a link', async () => {
    const groups = await searchEverything(owner, { q: 'quokka' });
    for (const hit of groups.find((group) => group.key === 'contacts')?.hits ?? []) {
      expect(hit.hint).toBeNull();
    }
    for (const group of groups) {
      for (const hit of group.hits) {
        expect(hit.href).toMatch(/^\/[a-z-]+(\/[0-9a-f-]{36})?$/);
      }
    }
  });

  it('a staff member finds only their own records, and no staff', async () => {
    const groups = await searchEverything(max, { q: 'quokka' });
    expect(ids(groups, 'contacts')).toEqual([maxsContact]);
    expect(ids(groups, 'opportunities')).toEqual([maxsDeal]);
    expect(ids(groups, 'tasks')).toEqual([maxsTask]);
    expect(groups.some((group) => group.key === 'staff')).toBe(false);
  });

  it('searching staff needs employees.manage, which a manager does not have by default', async () => {
    const groups = await searchEverything(manager, { q: 'quokka' });
    expect(groups.some((group) => group.key === 'staff')).toBe(false);
    await expectCode(() => searchStaffOptions(manager, { q: 'quokka' }), 'FORBIDDEN');
  });

  it('another business finds only its own records', async () => {
    const groups = await searchEverything(betaOwner, { q: 'quokka' });
    const everything = groups.flatMap((group) => group.hits.map((hit) => hit.id));
    expect(everything).toEqual(expect.arrayContaining([betaContact, betaDeal]));
    for (const id of [ownersContact, maxsContact, ownersDeal, maxsDeal, ownersTask, maxsTask]) {
      expect(everything).not.toContain(id);
    }
    expect(ids(groups, 'staff')).toEqual([]);
  });

  it('needs at least two characters', () => {
    expect(commandSearchSchema.safeParse({ q: 'q' }).success).toBe(false);
    expect(commandSearchSchema.safeParse({ q: ' qu ' }).success).toBe(true);
  });
});

const taskCount = async () =>
  Number(
    (
      await rows<{ n: number }>(
        sql`select count(*)::int as n from tasks where tenant_id = ${alphaTenant}`,
      )
    )[0]?.n,
  );

describe('MeroAI prepares tasks; people create them', () => {
  it('fills a task in from a deal’s name, linking its contact, and saves nothing', async () => {
    const before = await taskCount();
    const draft = artifactOf<TaskDraftArtifact>(
      await createTaskTool.run(
        { title: 'Call about the quote', opportunityName: 'Quokka fit-out', type: 'call' },
        toolContext(owner),
      ),
    );
    expect(draft).toMatchObject({
      kind: 'task_draft',
      opportunityId: ownersDeal,
      contactId: ownersContact,
      type: 'call',
      assignedTo: null,
    });
    expect(await taskCount()).toBe(before);
  });

  it('gives a task to a named colleague only when the person may assign others', async () => {
    const forMia = artifactOf<TaskDraftArtifact>(
      await createTaskTool.run({ title: 'Check stock', assigneeName: 'Mia' }, toolContext(owner)),
    );
    expect(forMia.assignedTo).toBe(miaId);

    const refused = await createTaskTool.run(
      { title: 'Check stock', assigneeName: 'Mona' },
      toolContext(max),
    );
    expect(refused.kind).toBe('feedback');
  });

  it("cannot link a colleague's deal outside the person's scope, or another business's", async () => {
    expect(
      (
        await createTaskTool.run(
          { title: 'Follow up', opportunityName: 'Quokka fit-out' },
          toolContext(max),
        )
      ).kind,
    ).toBe('feedback');
    expect(
      (
        await createTaskTool.run(
          { title: 'Follow up', opportunityId: ownersDeal },
          toolContext(betaOwner),
        )
      ).kind,
    ).toBe('feedback');
    // A contact the person cannot see leaves the task unlinked, and says so.
    const unlinked = artifactOf<TaskDraftArtifact>(
      await createTaskTool.run(
        { title: 'Follow up', contactName: 'Quokka Owned' },
        toolContext(max),
      ),
    );
    expect(unlinked.contactId).toBeNull();
    expect(unlinked.warnings.length).toBeGreaterThan(0);
  });

  it('creates the approved task through the tasks service and records the approval', async () => {
    const created = await approveTaskDraft(
      owner,
      createTaskSchema.parse({ title: 'Approved quokka task', contactId: ownersContact }),
    );
    const [audit] = await rows<{ entity_id: string }>(sql`
      select entity_id from audit_logs where tenant_id = ${alphaTenant}
        and action = 'ai_approve' and entity_type = 'task' and entity_id = ${created.id}`);
    expect(audit?.entity_id).toBe(created.id);
  });

  it('refuses an approval that gives the task to someone the person may not assign', async () => {
    await expectCode(
      () =>
        approveTaskDraft(
          max,
          createTaskSchema.parse({ title: 'Not mine to give', assignedTo: owner.userId }),
        ),
      'FORBIDDEN',
    );
    await expectCode(
      () =>
        approveTaskDraft(
          max,
          createTaskSchema.parse({ title: 'Not my record', contactId: ownersContact }),
        ),
      'NOT_FOUND',
    );
  });
});

describe('MeroAI prepares stage moves; people confirm them', () => {
  it('finds the stage by part of its name and prepares the move without making it', async () => {
    const move = artifactOf<StageMoveArtifact>(
      await moveOpportunityStageTool.run(
        { opportunityName: 'Quokka fit-out', stageName: 'prop' },
        toolContext(owner),
      ),
    );
    expect(move).toMatchObject({
      opportunityId: ownersDeal,
      fromStageName: 'New',
      toStageName: 'Proposal',
      toCategory: 'open',
    });
    const [deal] = await rows<{ name: string }>(sql`
      select s.name from opportunities o join pipeline_stages s on s.id = o.stage_id
      where o.id = ${ownersDeal}`);
    expect(deal?.name).toBe('New');
  });

  it('offers the lost reasons for a lost stage, and lists the stages for an unknown one', async () => {
    const lost = artifactOf<StageMoveArtifact>(
      await moveOpportunityStageTool.run(
        { opportunityId: ownersDeal, stageName: 'lost' },
        toolContext(owner),
      ),
    );
    expect(lost.toCategory).toBe('lost');
    expect(lost.lostReasons.length).toBeGreaterThan(0);

    const unknown = await moveOpportunityStageTool.run(
      { opportunityId: ownersDeal, stageName: 'Banana' },
      toolContext(owner),
    );
    expect(unknown.kind).toBe('feedback');
    expect(unknown.kind === 'feedback' && unknown.data.stages).toContain('Proposal');

    const same = await moveOpportunityStageTool.run(
      { opportunityId: ownersDeal, stageName: 'New' },
      toolContext(owner),
    );
    expect(same.kind).toBe('feedback');
  });

  it("cannot prepare or approve a move on a deal outside the person's scope or business", async () => {
    expect(
      (
        await moveOpportunityStageTool.run(
          { opportunityName: 'Quokka fit-out', stageName: 'Proposal' },
          toolContext(max),
        )
      ).kind,
    ).toBe('feedback');
    expect(
      (
        await moveOpportunityStageTool.run(
          { opportunityId: ownersDeal, stageName: 'Proposal' },
          toolContext(betaOwner),
        )
      ).kind,
    ).toBe('feedback');

    const own = artifactOf<StageMoveArtifact>(
      await moveOpportunityStageTool.run(
        { opportunityName: 'Quokka max deal', stageName: 'Contacted' },
        toolContext(max),
      ),
    );
    await expectCode(
      () =>
        approveStageMove(max, moveStageSchema.parse({ id: ownersDeal, stageId: own.toStageId })),
      'NOT_FOUND',
    );
    await expectCode(
      () =>
        approveStageMove(
          betaOwner,
          moveStageSchema.parse({ id: ownersDeal, stageId: own.toStageId }),
        ),
      'NOT_FOUND',
    );
  });

  it('makes the confirmed move through the opportunities service and records the approval', async () => {
    const move = artifactOf<StageMoveArtifact>(
      await moveOpportunityStageTool.run(
        { opportunityId: ownersDeal, stageName: 'Proposal' },
        toolContext(owner),
      ),
    );
    const result = await approveStageMove(
      owner,
      moveStageSchema.parse({ id: ownersDeal, stageId: move.toStageId }),
    );
    expect(result).toEqual({ id: ownersDeal, pendingApproval: false });
    const [deal] = await rows<{ stage_id: string }>(
      sql`select stage_id from opportunities where id = ${ownersDeal}`,
    );
    expect(deal?.stage_id).toBe(move.toStageId);
    const [audit] = await rows<{ n: number }>(sql`
      select count(*)::int as n from audit_logs where tenant_id = ${alphaTenant}
        and action = 'ai_approve' and entity_type = 'opportunity' and entity_id = ${ownersDeal}`);
    expect(audit?.n).toBe(1);
  });

  it('still asks for a lost reason, as the board does', async () => {
    const lost = artifactOf<StageMoveArtifact>(
      await moveOpportunityStageTool.run(
        { opportunityId: ownersDeal, stageName: 'Lost' },
        toolContext(owner),
      ),
    );
    await expectCode(
      () =>
        approveStageMove(owner, moveStageSchema.parse({ id: ownersDeal, stageId: lost.toStageId })),
      'VALIDATION',
    );
  });
});

describe('MeroAI reviews tasks from the rows themselves', () => {
  it('summarises the admin’s overdue tasks with exact counts', async () => {
    const review = artifactOf<TaskReviewArtifact>(
      await reviewTasksTool.run({ view: 'overdue', whose: 'mine' }, toolContext(owner)),
    );
    expect(review.tasks.map((task) => task.id)).toContain(ownersTask);
    expect(review.tasks.map((task) => task.id)).not.toContain(maxsTask);
    expect(review.summary.join(' ')).toMatch(/high priority/);
    const quote = review.tasks.find((task) => task.id === ownersTask);
    expect(quote).toMatchObject({ daysOverdue: 3, href: `/opportunities/${ownersDeal}` });
  });

  it("gives a staff member only their own tasks, even when they ask for everyone's", async () => {
    const review = artifactOf<TaskReviewArtifact>(
      await reviewTasksTool.run({ view: 'overdue', whose: 'everyone' }, toolContext(max)),
    );
    expect(review.whose).toBe('mine');
    expect(review.tasks.map((task) => task.id)).toEqual([maxsTask]);
  });

  it('lets the admin see everyone’s, and never another business’s', async () => {
    const review = artifactOf<TaskReviewArtifact>(
      await reviewTasksTool.run({ view: 'overdue', whose: 'everyone' }, toolContext(owner)),
    );
    expect(review.tasks.map((task) => task.id)).toEqual(
      expect.arrayContaining([ownersTask, maxsTask]),
    );
    const beta = artifactOf<TaskReviewArtifact>(
      await reviewTasksTool.run({ view: 'overdue', whose: 'everyone' }, toolContext(betaOwner)),
    );
    expect(beta.total).toBe(0);
  });
});

describe('names are matched, never guessed', () => {
  const stage = (name: string, category: Stage['category'] = 'open', isActive = true) =>
    ({ id: name, name, category, isActive }) as Stage;
  const stages = [
    stage('New'),
    stage('Proposal sent'),
    stage('Proposal signed'),
    stage('Closed won', 'won'),
    stage('Lost', 'lost'),
    stage('Archived', 'open', false),
  ];

  it('prefers an exact stage name, then a prefix, then a part, and asks when several fit', () => {
    expect(matchStage(stages, 'new')).toMatchObject({ kind: 'found', stage: { name: 'New' } });
    expect(matchStage(stages, 'proposal')).toMatchObject({ kind: 'ambiguous' });
    expect(matchStage(stages, 'signed')).toMatchObject({ stage: { name: 'Proposal signed' } });
    expect(matchStage(stages, 'won')).toMatchObject({ stage: { name: 'Closed won' } });
    expect(matchStage(stages, 'archived')).toMatchObject({ kind: 'none' });
  });

  it('matches a colleague by full name, a unique first name or a unique part', () => {
    const members = [
      { userId: '1', fullName: 'Mia Member' },
      { userId: '2', fullName: 'Max Member' },
      { userId: '3', fullName: 'Mona Manager' },
    ] as Parameters<typeof matchMember>[0];
    expect(matchMember(members, 'max member')).toMatchObject({ member: { userId: '2' } });
    expect(matchMember(members, 'Mona')).toMatchObject({ member: { userId: '3' } });
    expect(matchMember(members, 'member')).toMatchObject({ kind: 'ambiguous' });
    expect(matchMember(members, 'Zed')).toMatchObject({ kind: 'none' });
  });

  it('naming yourself keeps the task yours, without needing to assign others', async () => {
    const result = await createTaskTool.run(
      { title: 'For Mia', assigneeName: 'Mia Member' },
      toolContext(mia),
    );
    // Naming yourself is fine: the task is simply yours.
    expect(artifactOf<TaskDraftArtifact>(result).assignedTo).toBeNull();
  });
});
