import 'server-only';

import { z } from 'zod';

import { daysBetweenDates, instantToZoned } from '@/lib/dates';
import { listActiveMembers } from '@/modules/members/queries';
import { countTasks, listTaskAssignees, listTasks } from '@/modules/tasks/queries';
import { TASK_PRIORITIES, TASK_TYPES } from '@/modules/tasks/schemas';
import { hasPermission } from '@/server/context';

import type { TaskDraftArtifact, TaskReviewArtifact, TaskReviewItem } from '../types';
import {
  feedback,
  matchMember,
  resolveContact,
  resolveOpportunity,
  type ToolDefinition,
} from './shared';

const createArgs = z.object({
  title: z.string().trim().min(1).max(200),
  dueDate: z.iso.date().optional(),
  type: z.enum(TASK_TYPES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeName: z.string().trim().max(120).optional(),
  contactId: z.uuid().optional(),
  contactName: z.string().trim().max(160).optional(),
  opportunityId: z.uuid().optional(),
  opportunityName: z.string().trim().max(200).optional(),
});
type CreateArgs = z.output<typeof createArgs>;

/**
 * A follow-up task, filled in for the person to check (ADR-115). The contact, opportunity and
 * assignee are looked up through their modules' scoped queries, so a name the person cannot see
 * matches nothing. Nothing is saved here: the card's Create task button runs the tasks service,
 * which checks permission, scope and assignment again.
 */
export const createTaskTool: ToolDefinition<CreateArgs> = {
  name: 'create_task',
  description:
    'Prepare a follow-up task (a call, email, meeting or to-do) for the user to confirm, optionally linked to a contact or opportunity and given to a colleague. Use for "remind me to…", "create a task to…", "add a follow-up…".',
  parameters: {
    type: 'object',
    properties: {
      title: {
        type: 'string',
        description: 'What needs doing, as a short instruction, e.g. "Call Ana about the quote".',
      },
      dueDate: { type: 'string', description: 'YYYY-MM-DD, resolved from today when relative.' },
      type: { type: 'string', enum: [...TASK_TYPES] },
      priority: { type: 'string', enum: [...TASK_PRIORITIES] },
      assigneeName: {
        type: 'string',
        description: 'Only when the user names a colleague to give it to.',
      },
      contactId: { type: 'string', description: 'The id of the contact the user is viewing.' },
      contactName: { type: 'string', description: 'The person the task is about, if named.' },
      opportunityId: { type: 'string', description: 'The id of the opportunity being viewed.' },
      opportunityName: { type: 'string', description: 'The deal the task is about, if named.' },
    },
    required: ['title'],
  },
  args: createArgs,
  available: ({ ctx }) => hasPermission(ctx, 'tasks.manage'),

  async run(input, { ctx, today }) {
    const warnings: string[] = [];

    let opportunityId: string | null = null;
    let opportunityName: string | null = null;
    let contactFromOpportunity: { id: string; name: string } | null = null;
    if (input.opportunityId || input.opportunityName) {
      const match = await resolveOpportunity(ctx, input);
      if (match.kind === 'ambiguous') {
        return feedback('Several opportunities match. Ask the user which one they mean.', {
          options: match.options.map((option) => ({ name: option.name, contact: option.contact })),
        });
      }
      if (match.kind === 'none') {
        return feedback(
          'No opportunity the user can see matches that. Ask them to check the name, or leave the task unlinked.',
        );
      }
      opportunityId = match.opportunity.id;
      opportunityName = match.opportunity.name;
      contactFromOpportunity = {
        id: match.opportunity.contactId,
        name: match.opportunity.contactName,
      };
    }

    let contactId: string | null = null;
    let contactName: string | null = null;
    if (input.contactId || input.contactName) {
      const match = await resolveContact(ctx, input);
      if (match.kind === 'ambiguous') {
        return feedback('Several contacts match. Ask the user which one they mean.', {
          options: match.options.map((option) => option.name),
        });
      }
      if (match.kind === 'none') {
        // A name that matches nobody may be someone outside the CRM ("call the plumber"): the
        // task is still useful unlinked, and the person can see that it is.
        if (input.contactId || !contactFromOpportunity) {
          warnings.push(
            `No contact matched “${input.contactName ?? 'that'}”, so it is not linked.`,
          );
        }
      } else {
        contactId = match.contact.id;
        contactName = match.contact.fullName;
      }
    }
    if (!contactId && contactFromOpportunity) {
      contactId = contactFromOpportunity.id;
      contactName = contactFromOpportunity.name;
    }

    const assignees = await listTaskAssignees(ctx);
    let assignedTo: string | null = null;
    let assigneeName: string | null = null;
    if (input.assigneeName) {
      const match = matchMember(await listActiveMembers(ctx), input.assigneeName);
      if (match.kind === 'ambiguous') {
        return feedback('Several colleagues match. Ask the user which one they mean.', {
          options: match.names,
        });
      }
      if (match.kind === 'none') {
        return feedback('No active colleague has that name. Ask the user who it is for.');
      }
      if (match.member.userId !== ctx.userId) {
        if (!assignees.some((option) => option.value === match.member.userId)) {
          return feedback(
            'The user can only create tasks for themselves, or cannot give tasks to that colleague. Offer to create it for them instead.',
          );
        }
        assignedTo = match.member.userId;
        assigneeName = match.member.fullName;
      }
    }

    if (input.dueDate && input.dueDate < today) {
      warnings.push('The due date is in the past.');
    }

    const artifact: TaskDraftArtifact = {
      kind: 'task_draft',
      title: input.title,
      dueDate: input.dueDate ?? null,
      type: input.type ?? 'follow_up',
      priority: input.priority ?? 'normal',
      assignedTo,
      assigneeName,
      contactId,
      contactName,
      opportunityId,
      opportunityName,
      assignees,
      warnings,
    };
    return {
      kind: 'artifact',
      artifact,
      reply: 'Here is the task. Check it, then press Create task to add it.',
      audit: {
        linkedContact: Boolean(contactId),
        linkedOpportunity: Boolean(opportunityId),
        forColleague: Boolean(assignedTo),
        dated: Boolean(input.dueDate),
      },
    };
  },
};

const reviewArgs = z.object({
  view: z.enum(['overdue', 'today', 'upcoming', 'open']).default('overdue'),
  whose: z.enum(['mine', 'everyone']).default('mine'),
});
type ReviewArgs = z.output<typeof reviewArgs>;

/** Tasks listed in the card; the counts in the summary cover them all. */
const MAX_LISTED = 25;
const VIEW_WORDS: Record<ReviewArgs['view'], string> = {
  overdue: 'overdue',
  today: 'due today',
  upcoming: 'due in the next 7 days',
  open: 'open',
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * The person's tasks, read through the tasks module's scoped list, with a summary worked out
 * here from the rows themselves (ADR-115): counts, priorities, the oldest and who holds them.
 * No model call, so the numbers are exact and the free quota is kept for writing.
 */
export const reviewTasksTool: ToolDefinition<ReviewArgs> = {
  name: 'review_tasks',
  description:
    'Summarise the user’s tasks: overdue, due today, due in the next 7 days, or all open ones, either their own or everyone’s they can see. Use for "what is overdue?", "summarise my tasks", "what is due today?".',
  parameters: {
    type: 'object',
    properties: {
      view: { type: 'string', enum: ['overdue', 'today', 'upcoming', 'open'] },
      whose: {
        type: 'string',
        enum: ['mine', 'everyone'],
        description: '"everyone" only when the user asks about the team or other people.',
      },
    },
  },
  args: reviewArgs,
  available: ({ ctx }) => hasPermission(ctx, 'tasks.view'),

  async run(input, { ctx, today }) {
    // A person who sees only their own tasks gets their own, whatever they asked for.
    const whose = ctx.grants.get('tasks.view') === 'own' ? 'mine' : input.whose;
    const assignee = whose === 'mine' ? { assignee: 'me' as const } : {};
    // The list stops at 200 rows; the count is exact, so the first line never undercounts.
    const [rows, counts] = await Promise.all([
      listTasks(ctx, { view: input.view, ...assignee }),
      countTasks(ctx, assignee),
    ]);
    const total = Math.max(counts[input.view], rows.length);
    const zone = ctx.tenant.timezone;
    const items: TaskReviewItem[] = rows.map((row) => {
      const dueDate = row.dueAt ? instantToZoned(zone, row.dueAt).date : null;
      const late = dueDate && dueDate < today ? daysBetweenDates(dueDate, today) : null;
      return {
        id: row.id,
        title: row.title,
        dueDate,
        daysOverdue: late,
        priority: row.priority as TaskReviewItem['priority'],
        assigneeName: row.assigneeName,
        linkedLabel: row.opportunityName ?? row.contactName,
        href: row.opportunityId
          ? `/opportunities/${row.opportunityId}`
          : row.contactId
            ? `/contacts/${row.contactId}`
            : `/tasks${input.view === 'open' ? '' : `?view=${input.view}`}`,
      };
    });

    const words = VIEW_WORDS[input.view];
    const owner = whose === 'mine' ? 'You have' : 'There are';
    const summary: string[] = [];
    if (items.length === 0) {
      summary.push(`${owner === 'You have' ? 'You have no' : 'There are no'} ${words} tasks.`);
    } else {
      summary.push(`${owner} ${plural(total, `${words} task`)}.`);
      if (total > items.length) {
        summary.push(`The figures below cover the first ${items.length}.`);
      }
      const high = items.filter((item) => item.priority === 'high').length;
      if (high > 0) summary.push(`${high} ${high === 1 ? 'is' : 'are'} high priority.`);
      const oldest = items
        .filter((item) => item.daysOverdue !== null)
        .sort((a, b) => (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0))[0];
      if (oldest?.daysOverdue) {
        summary.push(
          `The oldest is ${plural(oldest.daysOverdue, 'day')} overdue: “${oldest.title}”.`,
        );
      }
      const undated = items.filter((item) => !item.dueDate).length;
      if (undated > 0)
        summary.push(`${plural(undated, 'task')} ${undated === 1 ? 'has' : 'have'} no due date.`);
      if (whose === 'everyone') {
        const byPerson = new Map<string, number>();
        for (const item of items) {
          const name = item.assigneeName ?? 'Nobody';
          byPerson.set(name, (byPerson.get(name) ?? 0) + 1);
        }
        const top = [...byPerson.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
        summary.push(
          `Most are with ${top.map(([name, count]) => `${name} (${count})`).join(', ')}.`,
        );
      }
      const linked = new Map<string, number>();
      for (const item of items) {
        if (item.linkedLabel) linked.set(item.linkedLabel, (linked.get(item.linkedLabel) ?? 0) + 1);
      }
      const busiest = [...linked.entries()].sort((a, b) => b[1] - a[1])[0];
      if (busiest && busiest[1] > 1) {
        summary.push(`${busiest[1]} are for ${busiest[0]}.`);
      }
    }

    const artifact: TaskReviewArtifact = {
      kind: 'task_review',
      view: input.view,
      whose,
      total,
      summary,
      tasks: items.slice(0, MAX_LISTED),
    };
    return {
      kind: 'artifact',
      artifact,
      reply: summary.join(' '),
      audit: { view: input.view, whose, tasks: items.length },
    };
  },
};
