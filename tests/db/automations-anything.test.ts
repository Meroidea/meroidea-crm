import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { addDaysToDate, zonedDateTimeToInstant, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { buildAutomationWithMeroAI } from '@/modules/ai/meroai-automations';
import {
  countStepsDone,
  getAutomationEditorOptions,
  listAutomations,
  listEmailApprovals,
  listRecentRuns,
} from '@/modules/automations/queries';
import { recipesFor } from '@/modules/automations/recipes';
import { emitDueEvents, processAutomationEvents } from '@/modules/automations/runner';
import { saveAutomationSchema } from '@/modules/automations/schemas';
import {
  approveEmail,
  declineEmail,
  deleteAutomation,
  saveAutomation,
  setAutomationActive,
} from '@/modules/automations/service';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import { saveInvoiceSchema } from '@/modules/invoices/schemas';
import { markInvoicePaid, markInvoiceSent, saveInvoice } from '@/modules/invoices/service';
import { createTicket } from '@/modules/helpdesk/service';
import { saveQuoteSchema } from '@/modules/quotes/schemas';
import { markQuoteSent, saveQuote } from '@/modules/quotes/service';
import { submitReview } from '@/modules/reviews/public';
import { listReviewLinks } from '@/modules/reviews/queries';
import { submitReviewSchema } from '@/modules/reviews/schemas';
import { saveReviewLink } from '@/modules/reviews/service';
import { listLeaveTypes } from '@/modules/timeoff/queries';
import { requestLeaveSchema } from '@/modules/timeoff/schemas';
import { requestLeave } from '@/modules/timeoff/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

type Sent = { to: string; subject: string; replyTo?: string; text?: string };
const outbox = vi.hoisted(() => ({ sent: [] as Sent[], down: false }));
vi.mock('@/server/email', () => ({
  isEmailConfigured: () => true,
  sendEmail: async (message: Sent) => {
    if (outbox.down) return { sent: false, reason: 'failed' };
    outbox.sent.push(message);
    return { sent: true };
  },
}));

const model = vi.hoisted(() => ({ answers: [] as unknown[], seen: [] as string[] }));
vi.mock('@/server/ai', () => ({
  isAiConfigured: () => true,
  aiService: {
    isConfigured: () => true,
    modelFor: () => 'test-model',
    generateJson: async (_tier: string, request: { contents: unknown }) => {
      model.seen.push(JSON.stringify(request.contents));
      return model.answers.shift();
    },
  },
}));

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const TZ = 'Australia/Sydney';
const today = zonedToday(TZ);
const at = (date: string, time: string) => zonedDateTimeToInstant(TZ, date, time);

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let manager: TenantContext;
let member: TenantContext;
let other: { tenantId: string; ownerId: string; ctx: TenantContext };

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await adminDb().execute(query)) as unknown as T[];

async function code(run: Promise<unknown>) {
  const error = await run.then(
    () => null,
    (caught: unknown) => caught,
  );
  return error instanceof AppError ? error.code : error;
}

const rule = (input: Record<string, unknown>) =>
  saveAutomationSchema.parse({ isActive: true, conditions: {}, ...input });

const email = (config: Record<string, unknown> = {}) => ({
  type: 'send_email',
  config: { subject: 'About {name}', body: 'Hello {first_name}\n\nFrom {my_name}', ...config },
});

const wait = (amount: number, unit = 'days') => ({ type: 'wait', config: { amount, unit } });

async function person(name: string, extra: Record<string, unknown> = {}) {
  return createContact(
    owner,
    createContactSchema.parse({
      firstName: name,
      lastName: 'Example',
      email: mail(name.toLowerCase()),
      ...extra,
    }),
  );
}

async function sentInvoice(customer: string, dueDate: string) {
  const { id } = await saveInvoice(
    owner,
    saveInvoiceSchema.parse({
      customerName: customer,
      customerEmail: mail(customer.toLowerCase()),
      issueDate: addDaysToDate(dueDate, -14),
      dueDate,
      taxRate: '10',
      lines: [{ description: 'Work', quantity: '1', unitPrice: '100' }],
    }),
  );
  await markInvoiceSent(owner, id);
  return id;
}

/** As if the rule had been on for a while. */
const onSince = (id: string, date: string) =>
  adminDb().execute(
    sql`update automations set active_since = ${at(date, '00:00').toISOString()}::timestamptz where id = ${id}`,
  );

const runsOf = async (name: string) =>
  (await listRecentRuns(owner)).filter((run) => run.automationName === name);

/** Lets a waiting run go on now. */
const endWait = () =>
  adminDb().execute(
    sql`update automation_runs set resume_at = now() where tenant_id = ${tenantId} and status = 'waiting'`,
  );

beforeAll(async () => {
  const a = await createWorkspace('Anything Alpha', mail('any-owner'));
  const managerId = await addMember(a.tenantId, mail('any-mgr'), 'Mia Manager', 'manager');
  const memberId = await addMember(a.tenantId, mail('any-member'), 'Max Member', 'member');
  tenantId = a.tenantId;
  userIds = [a.ownerId, managerId, memberId];
  await adminDb().execute(sql`update tenants set timezone = ${TZ} where id = ${tenantId}`);
  owner = await contextFor(a.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  member = await contextFor(memberId, tenantId);
  const b = await createWorkspace('Anything Beta', mail('any-other'));
  other = {
    tenantId: b.tenantId,
    ownerId: b.ownerId,
    ctx: await contextFor(b.ownerId, b.tenantId),
  };
}, 120_000);

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, userIds);
  if (other) await destroyWorkspace(other.tenantId, [other.ownerId]);
}, 60_000);

beforeEach(() => {
  outbox.sent = [];
  outbox.down = false;
  model.answers = [];
  model.seen = [];
});

describe('emails to customers', () => {
  it('prepares the email, waits for an OK, and sends the approved words once, as the approver', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Welcome',
        trigger: 'contact.created',
        actions: [
          email(),
          {
            type: 'create_task',
            config: { title: 'Call {name}', dueInDays: 1, assignTo: 'owner' },
          },
        ],
      }),
    );
    await person('Rita');
    await processAutomationEvents(tenantId);
    // Only the notice that one is waiting may go; nothing to the customer.
    expect(outbox.sent.map((sent) => sent.to)).not.toContain(mail('rita'));

    const { items, total } = await listEmailApprovals(owner);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      to: mail('rita'),
      subject: 'About Rita Example',
      problem: null,
    });
    expect(items[0]?.body).toContain('Hello Rita\n\nFrom Anything Alpha Owner');
    const runId = items[0]!.runId;
    const answer = { runId, subject: 'Hello Rita', body: 'Changed by hand' };

    // Staff without the permission, and another business, can neither see nor answer it.
    expect(await code(listEmailApprovals(member))).toBe('FORBIDDEN');
    expect(await code(approveEmail(member, answer))).toBe('FORBIDDEN');
    expect(await code(approveEmail(other.ctx, answer))).toBe('NOT_FOUND');
    expect(await code(declineEmail(other.ctx, runId))).toBe('CONFLICT');
    expect((await listEmailApprovals(other.ctx)).total).toBe(0);
    for (const ctx of [member, other.ctx]) {
      const taken = await withRls(ctx, (tx) =>
        tx.execute(sql`select app.automation_answer(${runId}::uuid, 'claim') as ok`),
      ).then(
        (result) => (result as unknown as { ok: boolean }[])[0]?.ok,
        () => 'refused',
      );
      expect(taken === false || taken === 'refused').toBe(true);
    }

    // A manager sees only their team's customers: they learn an email is there, not its words.
    const [hidden] = (await listEmailApprovals(manager)).items;
    expect(hidden).toMatchObject({ to: null, body: '', about: 'A record' });
    expect(hidden?.problem).toContain('don’t have access');
    expect(await code(approveEmail(manager, answer))).toBe('NOT_FOUND');

    // A failed send gives it back; two approvals at once send it once.
    outbox.down = true;
    expect(await code(approveEmail(owner, answer))).toBe('INTERNAL');
    outbox.down = false;
    expect((await listEmailApprovals(owner)).total).toBe(1);
    const both = await Promise.all([
      code(approveEmail(owner, answer)),
      code(approveEmail(owner, answer)),
    ]);
    expect([...both].sort()).toEqual(['CONFLICT', null].sort());
    const toRita = outbox.sent.filter((sent) => sent.to === mail('rita'));
    expect(toRita).toHaveLength(1);
    expect(toRita[0]?.subject).toBe('Hello Rita');

    // The rest of the run goes on by itself.
    await processAutomationEvents(tenantId);
    const [run] = await runsOf('Welcome');
    expect(run?.status).toBe('succeeded');
    expect(run?.steps.map((step) => step.type)).toEqual(['send_email', 'create_task']);
    expect(await countStepsDone(owner)).toBeGreaterThanOrEqual(2);
    await deleteAutomation(owner, id);
  });

  it('sends nothing when the answer is no', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({ name: 'Declined', trigger: 'contact.created', actions: [email()] }),
    );
    await person('Dana');
    await processAutomationEvents(tenantId);
    const [item] = (await listEmailApprovals(owner)).items;
    await declineEmail(owner, item!.runId);
    expect(await code(declineEmail(owner, item!.runId))).toBe('CONFLICT');
    expect((await listEmailApprovals(owner)).total).toBe(0);
    expect((await runsOf('Declined'))[0]?.status).toBe('skipped');
    expect(outbox.sent.map((sent) => sent.to)).not.toContain(mail('dana'));
    await deleteAutomation(owner, id);
  });

  it('sends by itself only when told to, and marketing only to people who agreed', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Offer',
        trigger: 'contact.created',
        actions: [email({ askFirst: false, marketing: true })],
      }),
    );
    const no = await person('Nadia');
    await processAutomationEvents(tenantId);
    expect(outbox.sent).toHaveLength(0);
    expect((await runsOf('Offer'))[0]?.steps[0]?.message).toContain('not agreed to marketing');

    const yes = await person('Yusuf');
    await adminDb().execute(
      sql`update contacts set marketing_consent = true where id in (${yes.id}, ${no.id})`,
    );
    await adminDb().execute(sql`update contacts set do_not_email = true where id = ${no.id}`);
    await processAutomationEvents(tenantId);
    expect(outbox.sent.map((sent) => [sent.to, sent.replyTo])).toEqual([
      [mail('yusuf'), mail('any-owner')],
    ]);
    expect(outbox.sent[0]?.text).toContain('tell us to stop');
    await deleteAutomation(owner, id);
  });

  it('refuses a review link before there is a review page', async () => {
    const save = () =>
      saveAutomation(
        owner,
        rule({
          name: 'Ask for a review',
          trigger: 'invoice.paid',
          actions: [email({ body: 'Tell us: {review_link}' })],
        }),
      );
    expect(await code(save())).toBe('VALIDATION');
    await saveReviewLink(owner, { name: 'Counter', prompt: 'How did we do?', isActive: true });
    const { id } = await save();
    await person('Paige');
    await markInvoicePaid(owner, await sentInvoice('Paige', today));
    await processAutomationEvents(tenantId);
    const [item] = (await listEmailApprovals(owner)).items;
    expect(item?.to).toBe(mail('paige'));
    expect(item?.body).toMatch(/\/r\/[A-Za-z0-9_-]{20}$/);
    await deleteAutomation(owner, id);
  });
});

describe('what the clock starts', () => {
  it('chases an overdue invoice after its days, once, and stops at the wait when it is paid', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Chase',
        trigger: 'invoice.overdue',
        conditions: { days: 3 },
        actions: [
          { type: 'remind_invoice', config: { askFirst: false } },
          wait(7),
          { type: 'remind_invoice', config: { askFirst: false } },
        ],
      }),
    );
    const late = await sentInvoice('Lena', addDaysToDate(today, -3));
    await sentInvoice('Soon', addDaysToDate(today, -2));
    // Switched on today: an invoice that was already long overdue is left alone.
    await sentInvoice('Ancient', addDaysToDate(today, -40));

    expect(await emitDueEvents(tenantId, at(today, '06:00'))).toBe(0);
    expect(await emitDueEvents(tenantId, at(today, '09:00'))).toBe(1);
    expect(await emitDueEvents(tenantId, at(today, '10:00'))).toBe(0);
    await processAutomationEvents(tenantId);
    expect(outbox.sent.map((sent) => sent.to)).toEqual([mail('lena')]);
    expect(outbox.sent[0]).toMatchObject({ replyTo: mail('any-owner') });
    expect(outbox.sent[0]?.text).toContain('$110 ');
    expect((await runsOf('Chase'))[0]?.status).toBe('waiting');

    // Nothing more until the wait is over; and by then it has been paid.
    await processAutomationEvents(tenantId);
    expect(outbox.sent).toHaveLength(1);
    await markInvoicePaid(owner, late);
    await endWait();
    await processAutomationEvents(tenantId);
    expect(outbox.sent).toHaveLength(1);
    const [run] = await runsOf('Chase');
    expect(run?.status).toBe('succeeded');
    expect(run?.steps.at(-1)?.message).toContain('Nothing is owed');
    await deleteAutomation(owner, id);
  });

  it('sends the second reminder when it is still unpaid, and nothing once switched off', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Chase twice',
        trigger: 'invoice.overdue',
        conditions: { days: 1 },
        actions: [
          { type: 'remind_invoice', config: { askFirst: false } },
          wait(7),
          { type: 'remind_invoice', config: { askFirst: false } },
        ],
      }),
    );
    await sentInvoice('Owen', addDaysToDate(today, -1));
    await emitDueEvents(tenantId, at(today, '09:00'));
    await processAutomationEvents(tenantId);
    await endWait();
    await processAutomationEvents(tenantId);
    expect(outbox.sent.filter((sent) => sent.to === mail('owen'))).toHaveLength(2);

    await sentInvoice('Petra', addDaysToDate(today, -1));
    await emitDueEvents(tenantId, at(today, '09:00'));
    await processAutomationEvents(tenantId);
    await setAutomationActive(owner, { id, isActive: false });
    await endWait();
    await processAutomationEvents(tenantId);
    expect(outbox.sent.filter((sent) => sent.to === mail('petra'))).toHaveLength(1);
    expect((await runsOf('Chase twice'))[0]?.steps.at(-1)?.message).toContain('switched off');
    await deleteAutomation(owner, id);
  });

  it('runs a schedule at its hour, once, and shows each person only what they may see', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Morning summary',
        trigger: 'schedule',
        conditions: { frequency: 'daily', hour: 8 },
        actions: [
          {
            type: 'send_summary',
            config: { to: 'users', userIds: [owner.userId, member.userId], email: true },
          },
        ],
      }),
    );
    await onSince(id, addDaysToDate(today, -1));
    expect(await emitDueEvents(tenantId, at(today, '07:59'))).toBe(0);
    expect(await emitDueEvents(tenantId, at(today, '08:05'))).toBe(1);
    expect(await emitDueEvents(tenantId, at(today, '09:05'))).toBe(0);
    await processAutomationEvents(tenantId);
    const notices = await rows<{ user_id: string; body: string }>(sql`
      select user_id, body from notifications where tenant_id = ${tenantId} and title = 'Morning summary'`);
    expect(notices).toHaveLength(2);
    expect(notices.find((n) => n.user_id === owner.userId)?.body).toContain(
      'overdue from customers',
    );
    expect(notices.find((n) => n.user_id === member.userId)?.body).not.toContain('customers');
    await deleteAutomation(owner, id);
  });

  it('keeps weekly and monthly schedules to their day', async () => {
    const make = (conditions: Record<string, unknown>) =>
      saveAutomation(
        owner,
        rule({
          name: 'Timed',
          trigger: 'schedule',
          conditions: { hour: 8, ...conditions },
          actions: [{ type: 'notify', config: { to: 'run_as', message: 'Time' } }],
        }),
      );
    const weekly = await make({ frequency: 'weekly', weekday: 1 });
    // Monday 4 January 2027, then the Tuesday after.
    await onSince(weekly.id, '2026-12-01');
    expect(await emitDueEvents(tenantId, at('2027-01-05', '09:00'))).toBe(0);
    expect(await emitDueEvents(tenantId, at('2027-01-04', '09:00'))).toBe(1);
    await deleteAutomation(owner, weekly.id);
    const monthly = await make({ frequency: 'monthly', dayOfMonth: 15 });
    await onSince(monthly.id, '2026-12-01');
    expect(await emitDueEvents(tenantId, at('2027-01-14', '09:00'))).toBe(0);
    expect(await emitDueEvents(tenantId, at('2027-01-15', '09:00'))).toBe(1);
    await deleteAutomation(owner, monthly.id);
  });

  it('greets a birthday, 29 February on the 28th in other years', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Birthdays',
        trigger: 'contact.birthday',
        actions: [{ type: 'notify', config: { to: 'run_as', message: 'It is {name}’s birthday' } }],
      }),
    );
    await onSince(id, '2026-12-01');
    const leap = await person('Leap');
    const plain = await person('Plain');
    await adminDb().execute(
      sql`update contacts set date_of_birth = '1996-02-29' where id = ${leap.id}`,
    );
    await adminDb().execute(
      sql`update contacts set date_of_birth = '1990-02-27' where id = ${plain.id}`,
    );
    expect(await emitDueEvents(tenantId, at('2027-02-27', '09:00'))).toBe(1);
    expect(await emitDueEvents(tenantId, at('2027-02-28', '09:00'))).toBe(1);
    expect(await emitDueEvents(tenantId, at('2028-02-28', '09:00'))).toBe(0);
    expect(await emitDueEvents(tenantId, at('2028-02-29', '09:00'))).toBe(1);
    await deleteAutomation(owner, id);
  });

  it('never lets a session run the clock', async () => {
    const refused = await withRls(owner, (tx) =>
      tx.execute(sql`select app.automation_emit_due(${tenantId}::uuid)`),
    ).then(
      () => false,
      () => true,
    );
    expect(refused).toBe(true);
  });

  it('hands an event the clock found to its own rule only', async () => {
    const make = (name: string, days: number) =>
      saveAutomation(
        owner,
        rule({
          name,
          trigger: 'invoice.overdue',
          conditions: { days },
          actions: [{ type: 'notify', config: { to: 'run_as', message: '{name}' } }],
        }),
      );
    const early = await make('Early', 2);
    const later = await make('Later', 20);
    await sentInvoice('Quinn', addDaysToDate(today, -2));
    await emitDueEvents(tenantId, at(today, '09:00'));
    await processAutomationEvents(tenantId);
    expect((await runsOf('Early')).length).toBeGreaterThan(0);
    expect(await runsOf('Later')).toHaveLength(0);
    await deleteAutomation(owner, early.id);
    await deleteAutomation(owner, later.id);
  });
});

describe('what else can set one off', () => {
  it('a quote accepted, a ticket, a poor review and a leave request each run once', async () => {
    const make = (name: string, trigger: string, conditions = {}) =>
      saveAutomation(
        owner,
        rule({
          name,
          trigger,
          conditions,
          actions: [{ type: 'notify', config: { to: 'run_as', message: `${name}: {name}` } }],
        }),
      );
    const made = [
      await make('Quote', 'quote.accepted'),
      await make('Ticket', 'ticket.created', { priority: 'high' }),
      await make('Review', 'review.received', { maxRating: 3 }),
      await make('Leave', 'leave.requested'),
      await make('Unanswered', 'quote.unanswered', { days: 3 }),
      await make('Late task', 'task.overdue', { days: 1 }),
    ];
    const contact = await person('Uma');
    const quote = async () => {
      const { id } = await saveQuote(
        owner,
        saveQuoteSchema.parse({
          contactId: contact.id,
          title: 'Fit-out',
          customerName: 'Uma Example',
          customerEmail: mail('uma'),
          issueDate: today,
          validUntil: addDaysToDate(today, 30),
          taxRate: '10',
          lines: [{ description: 'Labour', quantity: '1', unitPrice: '100' }],
        }),
      );
      await markQuoteSent(owner, id);
      return id;
    };
    const accepted = await quote();
    await adminDb().execute(
      sql`update quotes set status = 'accepted', decided_at = now() where id = ${accepted}`,
    );
    const open = await quote();
    await adminDb().execute(
      sql`update quotes set sent_at = now() - interval '3 days' where id = ${open}`,
    );
    const ticket = (priority: 'high' | 'low') =>
      createTicket(owner, {
        subject: `Broken ${priority}`,
        description: 'Please help',
        requesterName: 'Casey Customer',
        requesterEmail: null,
        priority,
        category: null,
        contactId: null,
        assigneeUserId: null,
      } as Parameters<typeof createTicket>[1]);
    await ticket('high');
    await ticket('low');
    const [link] = await listReviewLinks(owner);
    for (const rating of [5, 2]) {
      await submitReview(link!.publicToken, submitReviewSchema.parse({ rating }), '192.0.2.20');
    }
    const [type] = await listLeaveTypes(owner);
    await requestLeave(
      member,
      requestLeaveSchema.parse({
        leaveTypeId: type!.id,
        startsOn: '2031-03-03',
        endsOn: '2031-03-05',
        days: '3',
        note: '',
      }),
    );
    await adminDb().execute(sql`
      insert into tasks (tenant_id, title, assigned_to, created_by, due_at)
      values (${tenantId}, 'Ring the bank', ${owner.userId}, ${owner.userId}, now() - interval '1 day')`);
    await emitDueEvents(tenantId, at(today, '09:00'));
    await processAutomationEvents(tenantId);
    await processAutomationEvents(tenantId);

    const titles = (
      await rows<{ title: string }>(sql`
        select title from notifications where tenant_id = ${tenantId} and user_id = ${owner.userId}
          and title ~ '^(Quote|Ticket|Review|Leave|Unanswered|Late task): ' order by title`)
    ).map((row) => row.title);
    expect(titles).toHaveLength(6);
    expect(titles.join('\n')).toMatch(/Late task: Ring the bank/);
    expect(titles.join('\n')).toMatch(/Leave: Max Member: .+, 3 Mar 2031 to 5 Mar 2031/);
    expect(titles.join('\n')).toMatch(/Quote: quote .+ for Uma Example/);
    expect(titles.join('\n')).toMatch(/Review: 2-star review/);
    expect(titles.join('\n')).toMatch(/Ticket: ticket #\d+: Broken high/);
    for (const { id } of made) await deleteAutomation(owner, id);
  });
});

describe('a run that stops half-way', () => {
  it('is reported, never quietly done again', async () => {
    const { id } = await saveAutomation(
      owner,
      rule({
        name: 'Interrupted',
        trigger: 'contact.created',
        actions: [
          { type: 'notify', config: { to: 'run_as', message: 'New: {name}' } },
          wait(1),
          email(),
        ],
      }),
    );
    await person('Ines');
    await processAutomationEvents(tenantId);
    await adminDb().execute(sql`
      update automation_runs set status = 'running', resume_at = now() - interval '1 hour'
      where automation_id = ${id}`);
    await processAutomationEvents(tenantId);
    const [run] = await runsOf('Interrupted');
    expect(run?.status).toBe('failed');
    expect(run?.steps.at(-1)?.message).toContain('Interrupted');
    await deleteAutomation(owner, id);
  });
});

describe('describing an automation in your own words', () => {
  const answer = (automation: Record<string, unknown> | null, more = {}) => ({
    outcome: automation ? 'ready' : 'question',
    message: 'Here you are.',
    automation,
    ...more,
  });

  it('turns names into this business’s own records, saves nothing, and is recorded', async () => {
    const before = (await listAutomations(owner)).length;
    model.answers = [
      answer({
        name: 'Tell Mia',
        trigger: 'invoice.overdue',
        days: 5,
        steps: [
          { type: 'remind_invoice' },
          { type: 'notify', to: 'people', people: ['Mia'], text: '{name} is overdue' },
        ],
      }),
    ];
    const reply = await buildAutomationWithMeroAI(owner, {
      turns: [{ role: 'person', text: 'Chase invoices after five days and tell Mia' }],
    });
    expect(reply.draft).toMatchObject({
      trigger: 'invoice.overdue',
      conditions: { days: 5 },
      actions: [
        { type: 'remind_invoice', config: { askFirst: true } },
        { type: 'notify', config: { to: 'users', userIds: [manager.userId] } },
      ],
    });
    expect(await listAutomations(owner)).toHaveLength(before);
    // The model is told names, never ids or a customer.
    expect(model.seen[0]).not.toContain(manager.userId);
    expect(model.seen[0]).not.toContain('Rita');
    const [audit] = await rows<{ n: number }>(sql`
      select count(*)::int as n from audit_logs
      where tenant_id = ${tenantId} and action = 'ai_assist' and context ->> 'surface' = 'automations'`);
    expect(audit?.n).toBe(1);

    // What comes back can be switched on exactly as shown.
    const { id } = await saveAutomation(owner, rule({ ...reply.draft }));
    await deleteAutomation(owner, id);
  });

  it('asks the person when a name fits nobody, and lets the model put its own slip right', async () => {
    const step = { type: 'notify', to: 'people', people: ['Zebedee'], text: 'Hi' };
    model.answers = [answer({ name: 'A', trigger: 'invoice.paid', steps: [step] })];
    const asked = await buildAutomationWithMeroAI(owner, {
      turns: [{ role: 'person', text: 'Tell Zebedee' }],
    });
    expect(asked.draft).toBeNull();
    expect(asked.message).toContain('Zebedee');
    expect(asked.choices).toContain('Mia Manager');

    model.answers = [
      answer({ name: 'B', trigger: 'invoice.paid', steps: [{ type: 'draft_purchase_order' }] }),
      answer({
        name: 'B',
        trigger: 'invoice.paid',
        steps: [{ type: 'notify', to: 'me', text: 'Paid' }],
      }),
    ];
    const fixed = await buildAutomationWithMeroAI(owner, {
      turns: [{ role: 'person', text: 'Tell me when I am paid' }],
    });
    expect(fixed.draft?.actions[0]).toMatchObject({ type: 'notify', config: { to: 'run_as' } });
    expect(model.seen.at(-1)).toContain('[Check failed]');
  });

  it('is refused to staff who cannot manage automations', async () => {
    const turns = [{ role: 'person' as const, text: 'Email everyone' }];
    expect(await code(buildAutomationWithMeroAI(member, { turns }))).toBe('FORBIDDEN');
    expect(model.seen).toHaveLength(0);
  });
});

describe('what a person may set up', () => {
  it('offers and accepts only what they may see', async () => {
    const limited: TenantContext = {
      ...manager,
      grants: new Map([...manager.grants].filter(([key]) => key !== 'invoices.manage')),
    };
    expect((await getAutomationEditorOptions(owner)).triggers).toContain('invoice.overdue');
    expect((await getAutomationEditorOptions(limited)).triggers).not.toContain('invoice.overdue');
    expect(
      await code(
        saveAutomation(
          limited,
          rule({
            name: 'Peek',
            trigger: 'invoice.paid',
            actions: [{ type: 'notify', config: { to: 'run_as', message: '{name}' } }],
          }),
        ),
      ),
    ).toBe('FORBIDDEN');
  });

  it('every ready-made one can be switched on as it stands', async () => {
    const recipes = recipesFor(await getAutomationEditorOptions(owner));
    expect(recipes.length).toBeGreaterThanOrEqual(6);
    for (const recipe of recipes) {
      const { id } = await saveAutomation(owner, rule({ ...recipe.draft }));
      await deleteAutomation(owner, id);
    }
  });
});
