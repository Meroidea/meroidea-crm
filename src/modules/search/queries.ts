import 'server-only';

import { searchContactOptions } from '@/modules/contacts/queries';
import { searchStaffOptions } from '@/modules/hiring/staff-queries';
import { searchOpportunityOptions } from '@/modules/opportunities/queries';
import { searchOrganizationOptions } from '@/modules/organizations/queries';
import { searchProjectOptions } from '@/modules/projects/queries';
import { searchTaskOptions } from '@/modules/tasks/queries';
import { hasPermission, type TenantContext } from '@/server/context';

import type { CommandSearchInput } from './schemas';
import type { SearchGroup, SearchHit } from './types';

/** Per kind of record: enough to find the one meant, few enough to read at a glance. */
const PER_GROUP = 5;

const STATUS_WORDS: Record<string, string> = {
  won: 'Won',
  lost: 'Lost',
  on_hold: 'On hold',
  completed: 'Completed',
  pending: 'Starting soon',
  ended: 'Left',
};

/**
 * The command bar's search (ADR-115). Each kind of record is read through its own module's
 * query, so each keeps its permission, record scope, soft-delete filter and row-level security:
 * a person finds only what the matching list would show them. A kind the person cannot open (or
 * whose feature is off: such a permission counts as not granted) is not searched at all.
 */
export async function searchEverything(
  ctx: TenantContext,
  input: CommandSearchInput,
): Promise<SearchGroup[]> {
  const { q } = input;
  const labels = ctx.tenant.labels;
  const searches: Promise<SearchGroup>[] = [];

  if (hasPermission(ctx, 'contacts.view')) {
    searches.push(
      searchContactOptions(ctx, { q, limit: PER_GROUP }).then((rows) => ({
        key: 'contacts',
        title: labels.contact.plural,
        // The hint the picker shows is an email address: the command bar never shows contact
        // details, only names, since it may be open on a shared screen.
        hits: rows.map((row) => ({
          id: row.value,
          label: row.label,
          hint: null,
          href: `/contacts/${row.value}`,
        })),
      })),
    );
  }
  if (hasPermission(ctx, 'organizations.view')) {
    searches.push(
      searchOrganizationOptions(ctx, { q, limit: PER_GROUP }).then((rows) => ({
        key: 'organizations',
        title: labels.organization.plural,
        hits: rows.map((row) => ({
          id: row.value,
          label: row.label,
          hint: row.hint,
          href: `/organizations/${row.value}`,
        })),
      })),
    );
  }
  if (hasPermission(ctx, 'opportunities.view')) {
    searches.push(
      searchOpportunityOptions(ctx, { q, limit: PER_GROUP }).then((rows) => ({
        key: 'opportunities',
        title: labels.opportunity.plural,
        hits: rows.map((row) => ({
          id: row.value,
          label: row.label,
          hint: [row.contactName, row.status === 'open' ? row.stageName : STATUS_WORDS[row.status]]
            .filter(Boolean)
            .join(' · '),
          href: `/opportunities/${row.value}`,
        })),
      })),
    );
  }
  if (hasPermission(ctx, 'projects.view')) {
    searches.push(
      searchProjectOptions(ctx, { q, limit: PER_GROUP }).then((found) => ({
        key: 'projects',
        title: 'Projects',
        hits: [
          ...found.projects.map((row) => ({
            id: row.value,
            label: row.label,
            hint: STATUS_WORDS[row.status] ?? null,
            href: `/projects/${row.value}`,
          })),
          ...found.tasks.map((row) => ({
            id: row.value,
            label: row.label,
            hint: `Task in ${row.projectName}`,
            href: `/projects/${row.projectId}`,
          })),
        ].slice(0, PER_GROUP),
      })),
    );
  }
  if (hasPermission(ctx, 'tasks.view')) {
    searches.push(
      searchTaskOptions(ctx, { q, limit: PER_GROUP }).then((rows) => ({
        key: 'tasks',
        title: 'Tasks',
        hits: rows.map((row): SearchHit => {
          const due = row.dueAt
            ? `Due ${new Intl.DateTimeFormat('en-AU', {
                timeZone: ctx.tenant.timezone,
                day: 'numeric',
                month: 'short',
              }).format(row.dueAt)}`
            : null;
          return {
            id: row.id,
            label: row.title,
            hint: [row.opportunityName ?? row.contactName, due].filter(Boolean).join(' · ') || null,
            // A task has no page of its own: it opens where it belongs, or in the task list. Never
            // the title in the address: it can name a person (rules/security.md).
            href: row.opportunityId
              ? `/opportunities/${row.opportunityId}`
              : row.contactId
                ? `/contacts/${row.contactId}`
                : '/tasks',
          };
        }),
      })),
    );
  }
  if (hasPermission(ctx, 'employees.manage')) {
    searches.push(
      searchStaffOptions(ctx, { q, limit: PER_GROUP }).then((rows) => ({
        key: 'staff',
        title: 'Staff',
        hits: rows.map((row) => ({
          id: row.value,
          label: row.label,
          hint: STATUS_WORDS[row.status] ?? null,
          href: `/staff/${row.value}`,
        })),
      })),
    );
  }

  const groups = await Promise.all(searches);
  return groups.filter((group) => group.hits.length > 0);
}
