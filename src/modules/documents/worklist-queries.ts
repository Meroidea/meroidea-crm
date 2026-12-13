import 'server-only';

import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  contacts,
  documentRequirements,
  documentTypes,
  opportunities,
  opportunityItems,
  users,
} from '@/db/schema';
import { addDaysToDate, zonedToday } from '@/lib/dates';
import { scopeFilter } from '@/lib/permissions/scope';
import { contactScope } from '@/modules/contacts/access';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { EXPIRY_WARNING_DAYS, type DocumentStatus } from './formats';
import type { WorklistFilters, WorklistView } from './schemas';
import type { DocumentLevel } from './types';

/**
 * Checklists across records (ADR-106): what to chase, what waits to be verified, what is past its
 * due date, expiring or expired, for every record the person can see. A person's own documents
 * show when the person is in their contact scope or has an opportunity in their opportunity scope,
 * as on the checklist itself; the others follow the opportunity. Closed opportunities, lost items,
 * and removed or erased people are left out, as in the reminders.
 */

export type WorklistRow = {
  id: string;
  typeName: string;
  level: DocumentLevel;
  status: DocumentStatus;
  dueDate: string | null;
  expiresOn: string | null;
  contactId: string;
  contactName: string;
  opportunityId: string | null;
  opportunityName: string | null;
  itemTitle: string | null;
  ownerName: string | null;
};

export type Worklist = {
  rows: WorklistRow[];
  nextCursor: string | null;
  counts: Record<WorklistView, number>;
  types: { id: string; name: string }[];
};

const PAGE_SIZE = 50;
const owners = alias(users, 'worklist_owners');
// The same name is written into the `exists` below, which needs the table under it.
const theirOpportunities = alias(opportunities, 'worklist_their_opportunities');

function viewConditions(today: string): Record<WorklistView, SQL> {
  const r = documentRequirements;
  const open = inArray(r.status, ['pending', 'rejected']);
  const held = inArray(r.status, ['received', 'verified']);
  return {
    overdue: and(open, sql`${r.dueDate} < ${today}::date`)!,
    chase: open,
    verify: eq(r.status, 'received'),
    expiring: and(
      held,
      sql`${r.expiresOn} between ${today}::date and ${addDaysToDate(today, EXPIRY_WARNING_DAYS)}::date`,
    )!,
    expired: and(held, sql`${r.expiresOn} < ${today}::date`)!,
  };
}

/** Each view's order, as text so one keyset cursor works for all of them. */
const SORT: Record<WorklistView, { key: SQL<string>; descending: boolean }> = {
  overdue: { key: sql<string>`${documentRequirements.dueDate}::text`, descending: false },
  chase: {
    key: sql<string>`coalesce(${documentRequirements.dueDate}::text, '9999-12-31')`,
    descending: false,
  },
  verify: {
    key: sql<string>`to_char(${documentRequirements.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
    descending: false,
  },
  expiring: { key: sql<string>`${documentRequirements.expiresOn}::text`, descending: false },
  expired: { key: sql<string>`${documentRequirements.expiresOn}::text`, descending: true },
};

function visibleTo(ctx: TenantContext): SQL {
  const r = documentRequirements;
  const contactVisible = scopeFilter(ctx, 'contacts.view', contacts, contactScope);
  const throughOpportunity = scopeFilter(ctx, 'opportunities.view', theirOpportunities);
  const ownVisible = or(
    contactVisible ?? sql`true`,
    sql`exists (
      select 1 from ${opportunities} as ${sql.identifier('worklist_their_opportunities')}
      where ${theirOpportunities.tenantId} = ${r.tenantId}
        and ${theirOpportunities.contactId} = ${r.contactId}
        and ${theirOpportunities.deletedAt} is null
        and ${throughOpportunity ?? sql`true`})`,
  );
  const opportunityVisible = scopeFilter(ctx, 'opportunities.view', opportunities) ?? sql`true`;
  return or(
    and(isNull(r.opportunityId), ownVisible),
    and(isNotNull(r.opportunityId), opportunityVisible),
  )!;
}

function stillLive(): SQL {
  const r = documentRequirements;
  return and(
    isNull(contacts.deletedAt),
    isNull(contacts.anonymizedAt),
    or(
      isNull(r.opportunityId),
      and(isNull(opportunities.deletedAt), eq(opportunities.status, 'open')),
    ),
    or(
      isNull(r.opportunityItemId),
      and(isNull(opportunityItems.deletedAt), ne(opportunityItems.status, 'lost')),
    ),
  )!;
}

function parseCursor(cursor: string | undefined): { key: string; id: string } | null {
  if (!cursor) return null;
  const split = cursor.lastIndexOf('~');
  const key = cursor.slice(0, split);
  const id = cursor.slice(split + 1);
  if (split < 1 || !/^[0-9a-f-]{36}$/.test(id)) return null;
  return { key, id };
}

export async function getWorklist(
  ctx: TenantContext,
  filters: WorklistFilters,
  pageSize = PAGE_SIZE,
): Promise<Worklist> {
  requirePermission(ctx, 'documents.view');
  const today = zonedToday(ctx.tenant.timezone);
  const views = viewConditions(today);
  const r = documentRequirements;

  return withRls(ctx, async (tx) => {
    const base = (extra: (SQL | undefined)[]) =>
      tx
        .select({
          id: r.id,
          typeName: documentTypes.name,
          level: documentTypes.level,
          status: r.status,
          dueDate: r.dueDate,
          expiresOn: r.expiresOn,
          contactId: contacts.id,
          contactName: contacts.fullName,
          opportunityId: opportunities.id,
          opportunityName: opportunities.name,
          itemTitle: opportunityItems.title,
          ownerName: owners.fullName,
          sortKey: SORT[filters.view].key,
        })
        .from(r)
        .innerJoin(
          documentTypes,
          and(eq(documentTypes.tenantId, r.tenantId), eq(documentTypes.id, r.documentTypeId)),
        )
        .innerJoin(contacts, and(eq(contacts.tenantId, r.tenantId), eq(contacts.id, r.contactId)))
        .leftJoin(
          opportunities,
          and(eq(opportunities.tenantId, r.tenantId), eq(opportunities.id, r.opportunityId)),
        )
        .leftJoin(
          opportunityItems,
          and(
            eq(opportunityItems.tenantId, r.tenantId),
            eq(opportunityItems.id, r.opportunityItemId),
          ),
        )
        .leftJoin(
          owners,
          sql`${owners.id} = case when ${r.opportunityId} is null
            then ${contacts.ownerUserId} else ${opportunities.ownerUserId} end`,
        )
        .where(
          and(
            eq(r.tenantId, ctx.tenantId),
            stillLive(),
            visibleTo(ctx),
            filters.typeId ? eq(r.documentTypeId, filters.typeId) : undefined,
            ...extra,
          ),
        );

    const sort = SORT[filters.view];
    const cursor = parseCursor(filters.cursor);
    const after = cursor
      ? sort.descending
        ? sql`(${sort.key}, ${r.id}::text) < (${cursor.key}, ${cursor.id})`
        : sql`(${sort.key}, ${r.id}::text) > (${cursor.key}, ${cursor.id})`
      : undefined;
    const rows = await base([views[filters.view], after])
      .orderBy(
        sort.descending ? sql`${sort.key} desc` : sql`${sort.key} asc`,
        sort.descending ? sql`${r.id}::text desc` : sql`${r.id}::text asc`,
      )
      .limit(pageSize + 1);

    const countColumns = Object.fromEntries(
      (Object.keys(views) as WorklistView[]).map((view) => [
        view,
        sql<number>`count(*) filter (where ${views[view]})::int`,
      ]),
    ) as Record<WorklistView, SQL<number>>;
    const [counts] = await tx
      .select(countColumns)
      .from(r)
      .innerJoin(contacts, and(eq(contacts.tenantId, r.tenantId), eq(contacts.id, r.contactId)))
      .leftJoin(
        opportunities,
        and(eq(opportunities.tenantId, r.tenantId), eq(opportunities.id, r.opportunityId)),
      )
      .leftJoin(
        opportunityItems,
        and(
          eq(opportunityItems.tenantId, r.tenantId),
          eq(opportunityItems.id, r.opportunityItemId),
        ),
      )
      .where(
        and(
          eq(r.tenantId, ctx.tenantId),
          stillLive(),
          visibleTo(ctx),
          filters.typeId ? eq(r.documentTypeId, filters.typeId) : undefined,
        ),
      );

    const types = await tx
      .select({ id: documentTypes.id, name: documentTypes.name })
      .from(documentTypes)
      .where(and(eq(documentTypes.tenantId, ctx.tenantId), eq(documentTypes.isActive, true)))
      .orderBy(asc(documentTypes.position), asc(documentTypes.name))
      .limit(500);

    const page = rows.slice(0, pageSize);
    const last = page.at(-1);
    return {
      rows: page.map((row) => ({
        id: row.id,
        typeName: row.typeName,
        level: row.level,
        status: row.status,
        dueDate: row.dueDate,
        expiresOn: row.expiresOn,
        contactId: row.contactId,
        contactName: row.contactName ?? '',
        opportunityId: row.opportunityId,
        opportunityName: row.opportunityName,
        itemTitle: row.itemTitle,
        ownerName: row.ownerName,
      })),
      nextCursor: rows.length > pageSize && last ? `${last.sortKey}~${last.id}` : null,
      counts: counts ?? { overdue: 0, chase: 0, verify: 0, expiring: 0, expired: 0 },
      types,
    };
  });
}
