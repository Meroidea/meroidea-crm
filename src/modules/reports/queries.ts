import 'server-only';

import { and, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import {
  activities,
  contacts,
  leadSources,
  lostReasons,
  opportunities,
  pipelineStages,
  stageHistory,
  tasks,
  users,
} from '@/db/schema';
import { startOfZonedMonth, zonedToday } from '@/lib/dates';
import type { Grant } from '@/lib/permissions/catalog';
import { scopeFilter } from '@/lib/permissions/scope';
import { loadPipelineConfig } from '@/modules/pipelines/queries';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';
import { contactScope } from '@/modules/contacts/access';

/** Dates inside raw SQL need an explicit type; the driver can't infer one for a bare Date. */
const at = (date: Date) => sql`${date.toISOString()}::timestamptz`;

const RANK = { own: 1, team: 2, all: 3 } as const;
const rank = (grant: Grant | undefined) =>
  grant === undefined ? 0 : grant === true ? 3 : RANK[grant];

/** Money totals only when revenue access reaches as far as the report's scope. */
export function canSeeRevenueTotals(ctx: TenantContext): boolean {
  return rank(ctx.grants.get('revenue.view')) >= rank(ctx.grants.get('reports.view'));
}

function reportScope(ctx: TenantContext): SQL | undefined {
  return scopeFilter(ctx, 'reports.view', opportunities);
}

const live = (ctx: TenantContext) => [
  eq(opportunities.tenantId, ctx.tenantId),
  isNull(opportunities.deletedAt),
];

export type Dashboard = {
  showMoney: boolean;
  currency: string;
  kpis: {
    openCount: number;
    openValue: string;
    weightedValue: string;
    wonThisMonthCount: number;
    wonThisMonthValue: string;
    winRate: number | null;
    newContacts30d: number;
    newOpportunities30d: number;
  };
  stages: { id: string; name: string; color: string | null; count: number; value: string }[];
  trend: { month: string; won: string; created: number }[];
  sources: { name: string; count: number; won: number }[];
  stale: {
    id: string;
    name: string;
    contactName: string;
    stageName: string;
    days: number;
    ownerName: string | null;
  }[];
  leaderboard: { name: string; won: string; count: number }[];
};

/** Open deals whose stage says they have gone too long without activity, the quietest first. */
function quietDeals(tx: Tx, ctx: TenantContext) {
  const owners = alias(users, 'owners');
  return tx
    .select({
      id: opportunities.id,
      name: opportunities.name,
      contactName: contacts.fullName,
      stageName: pipelineStages.name,
      days: sql<number>`extract(day from now() - coalesce(${opportunities.lastActivityAt}, ${opportunities.stageEnteredAt}))::int`,
      ownerName: owners.fullName,
    })
    .from(opportunities)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.tenantId, opportunities.tenantId),
        eq(pipelineStages.id, opportunities.stageId),
      ),
    )
    .innerJoin(
      contacts,
      and(eq(contacts.tenantId, opportunities.tenantId), eq(contacts.id, opportunities.contactId)),
    )
    .leftJoin(owners, eq(owners.id, opportunities.ownerUserId))
    .where(
      and(
        ...live(ctx),
        scopeFilter(ctx, 'opportunities.view', opportunities),
        eq(opportunities.status, 'open'),
        sql`${pipelineStages.staleAfterDays} is not null`,
        sql`coalesce(${opportunities.lastActivityAt}, ${opportunities.stageEnteredAt}) < now() - make_interval(days => ${pipelineStages.staleAfterDays})`,
      ),
    )
    .orderBy(sql`coalesce(${opportunities.lastActivityAt}, ${opportunities.stageEnteredAt}) asc`)
    .limit(6);
}

/**
 * The deals going quiet that the person may see, for My Day. Needs only opportunities.view, not
 * the whole dashboard.
 */
export async function listQuietDeals(
  ctx: TenantContext,
): Promise<{ id: string; name: string; contactName: string; stageName: string; days: number }[]> {
  requirePermission(ctx, 'opportunities.view');
  const rows = await withRls(ctx, (tx) => quietDeals(tx, ctx));
  return rows.map((row) => ({ ...row, contactName: row.contactName ?? '' }));
}

export async function getDashboard(ctx: TenantContext): Promise<Dashboard | null> {
  // Sales figures: since the report library (ADR-120) the reports feature no longer needs contacts.
  if (!hasPermission(ctx, 'reports.view') || !hasFeature(ctx, 'contacts')) return null;
  const showMoney = canSeeRevenueTotals(ctx);
  const scope = reportScope(ctx);
  const monthStart = startOfZonedMonth(ctx.tenant.timezone);
  const since30 = new Date(Date.now() - 30 * 86_400_000);
  const since90 = new Date(Date.now() - 90 * 86_400_000);
  const since6m = new Date(Date.now() - 183 * 86_400_000);

  return withRls(ctx, async (tx) => {
    const pipeline = await loadPipelineConfig(tx, ctx);

    const [kpiRow] = await tx
      .select({
        openCount: sql<number>`count(*) filter (where ${opportunities.status} = 'open')::int`,
        openValue: sql<string>`coalesce(sum(${opportunities.amount}) filter (where ${opportunities.status} = 'open'), 0)::text`,
        weightedValue: sql<string>`coalesce(sum(${opportunities.amount} * coalesce(${pipelineStages.probability}, 0) / 100.0) filter (where ${opportunities.status} = 'open'), 0)::numeric(14,2)::text`,
        wonThisMonthCount: sql<number>`count(*) filter (where ${opportunities.status} = 'won' and ${opportunities.closedAt} >= ${at(monthStart)})::int`,
        wonThisMonthValue: sql<string>`coalesce(sum(${opportunities.amount}) filter (where ${opportunities.status} = 'won' and ${opportunities.closedAt} >= ${at(monthStart)}), 0)::text`,
        won90: sql<number>`count(*) filter (where ${opportunities.status} = 'won' and ${opportunities.closedAt} >= ${at(since90)})::int`,
        lost90: sql<number>`count(*) filter (where ${opportunities.status} = 'lost' and ${opportunities.closedAt} >= ${at(since90)})::int`,
        new30: sql<number>`count(*) filter (where ${opportunities.createdAt} >= ${at(since30)})::int`,
      })
      .from(opportunities)
      .innerJoin(
        pipelineStages,
        and(
          eq(pipelineStages.tenantId, opportunities.tenantId),
          eq(pipelineStages.id, opportunities.stageId),
        ),
      )
      .where(and(...live(ctx), scope));

    const [contactRow] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(contacts)
      .where(
        and(
          eq(contacts.tenantId, ctx.tenantId),
          isNull(contacts.deletedAt),
          gte(contacts.createdAt, since30),
          scopeFilter(ctx, 'contacts.view', contacts, contactScope),
        ),
      );

    const stageRows = await tx
      .select({
        stageId: opportunities.stageId,
        count: sql<number>`count(*)::int`,
        value: sql<string>`coalesce(sum(${opportunities.amount}), 0)::text`,
      })
      .from(opportunities)
      .where(and(...live(ctx), scope, eq(opportunities.status, 'open')))
      .groupBy(opportunities.stageId);

    const trendRows = await tx
      .select({
        month: sql<string>`to_char(date_trunc('month', ${opportunities.createdAt} at time zone ${ctx.tenant.timezone}), 'YYYY-MM')`,
        created: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .where(and(...live(ctx), scope, gte(opportunities.createdAt, since6m)))
      .groupBy(sql`1`);
    const wonRows = await tx
      .select({
        month: sql<string>`to_char(date_trunc('month', ${opportunities.closedAt} at time zone ${ctx.tenant.timezone}), 'YYYY-MM')`,
        won: sql<string>`coalesce(sum(${opportunities.amount}), 0)::text`,
      })
      .from(opportunities)
      .where(
        and(
          ...live(ctx),
          scope,
          eq(opportunities.status, 'won'),
          gte(opportunities.closedAt, since6m),
        ),
      )
      .groupBy(sql`1`);

    const sourceRows = await tx
      .select({
        name: sql<string>`coalesce(${leadSources.name}, 'Not recorded')`,
        count: sql<number>`count(*)::int`,
        won: sql<number>`count(*) filter (where ${opportunities.status} = 'won')::int`,
      })
      .from(opportunities)
      .leftJoin(
        leadSources,
        and(
          eq(leadSources.tenantId, opportunities.tenantId),
          eq(leadSources.id, opportunities.sourceId),
        ),
      )
      .where(and(...live(ctx), scope, gte(opportunities.createdAt, since90)))
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`)
      .limit(6);

    const owners = alias(users, 'owners');
    const staleRows = await quietDeals(tx, ctx);

    const quarterStart = new Date(Date.now() - 90 * 86_400_000);
    const leaderRows =
      ctx.grants.get('reports.view') === 'own'
        ? []
        : await tx
            .select({
              name: sql<string>`coalesce(${owners.fullName}, 'Unassigned')`,
              won: sql<string>`coalesce(sum(${opportunities.amount}), 0)::text`,
              count: sql<number>`count(*)::int`,
            })
            .from(opportunities)
            .leftJoin(owners, eq(owners.id, opportunities.ownerUserId))
            .where(
              and(
                ...live(ctx),
                scope,
                eq(opportunities.status, 'won'),
                gte(opportunities.closedAt, quarterStart),
              ),
            )
            .groupBy(sql`1`)
            .orderBy(sql`count(*) desc`)
            .limit(5);

    // The business's own calendar month, as the data is bucketed: in UTC, Sydney's 1st of the
    // month would still be last month until mid-morning.
    const [year, month] = zonedToday(ctx.tenant.timezone).split('-').map(Number) as [
      number,
      number,
    ];
    const months: string[] = [];
    for (let back = 5; back >= 0; back -= 1) {
      months.push(new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7));
    }
    const k = kpiRow ?? {
      openCount: 0,
      openValue: '0',
      weightedValue: '0',
      wonThisMonthCount: 0,
      wonThisMonthValue: '0',
      won90: 0,
      lost90: 0,
      new30: 0,
    };
    const mask = (value: string) => (showMoney ? value : '');

    return {
      showMoney,
      currency: ctx.tenant.currency,
      kpis: {
        openCount: k.openCount,
        openValue: mask(k.openValue),
        weightedValue: mask(k.weightedValue),
        wonThisMonthCount: k.wonThisMonthCount,
        wonThisMonthValue: mask(k.wonThisMonthValue),
        winRate: k.won90 + k.lost90 > 0 ? Math.round((k.won90 / (k.won90 + k.lost90)) * 100) : null,
        newContacts30d: contactRow?.total ?? 0,
        newOpportunities30d: k.new30,
      },
      stages: pipeline.stages
        .filter((stage) => stage.isActive && stage.category === 'open')
        .map((stage) => {
          const row = stageRows.find((candidate) => candidate.stageId === stage.id);
          return {
            id: stage.id,
            name: stage.name,
            color: stage.color,
            count: row?.count ?? 0,
            value: mask(row?.value ?? '0'),
          };
        }),
      trend: months.map((month) => ({
        month,
        created: trendRows.find((row) => row.month === month)?.created ?? 0,
        won: mask(wonRows.find((row) => row.month === month)?.won ?? '0'),
      })),
      sources: sourceRows,
      stale: staleRows.map((row) => ({ ...row, contactName: row.contactName ?? '' })),
      leaderboard: leaderRows.map((row) => ({ ...row, won: mask(row.won) })),
    };
  });
}

/** A report's window: from the start of one local day to the start of the day after another. */
export type ReportWindow = { from: Date; until: Date };

export type Reports = {
  showMoney: boolean;
  currency: string;
  funnel: { stage: string; reached: number }[];
  bySource: { name: string; created: number; won: number; lost: number }[];
  byOwner: { name: string; created: number; won: number; value: string }[];
  timeInStage: { stage: string; avgDays: number; visits: number }[];
  followUp: { onTime: number; late: number; open: number; overdue: number };
  activityByUser: {
    name: string;
    calls: number;
    emails: number;
    meetings: number;
    notes: number;
    total: number;
  }[];
  lostReasons: { name: string; count: number }[];
};

export async function getReports(ctx: TenantContext, window: ReportWindow): Promise<Reports> {
  requirePermission(ctx, 'reports.view');
  const showMoney = canSeeRevenueTotals(ctx);
  const scope = reportScope(ctx);
  const { from: since, until } = window;
  const within = (column: Parameters<typeof gte>[0]) => and(gte(column, since), lt(column, until));
  const owners = alias(users, 'owners');

  return withRls(ctx, async (tx) => {
    const pipeline = await loadPipelineConfig(tx, ctx);

    // Cohort funnel: of the opportunities created in range, how many ever reached each stage.
    const reachedRows = await tx
      .select({
        stageId: stageHistory.stageId,
        reached: sql<number>`count(distinct ${stageHistory.opportunityId})::int`,
      })
      .from(stageHistory)
      .innerJoin(
        opportunities,
        and(
          eq(opportunities.tenantId, stageHistory.tenantId),
          eq(opportunities.id, stageHistory.opportunityId),
        ),
      )
      .where(
        and(
          ...live(ctx),
          scope,
          isNull(stageHistory.opportunityItemId),
          within(opportunities.createdAt),
        ),
      )
      .groupBy(stageHistory.stageId);
    const ordered = pipeline.stages.filter((stage) => stage.isActive && stage.category !== 'lost');
    // Reaching a later stage implies passing the earlier ones, even if a stage was skipped.
    const funnel = ordered.map((stage, index) => ({
      stage: stage.name,
      reached: Math.max(
        0,
        ...ordered
          .slice(index)
          .map((later) => reachedRows.find((row) => row.stageId === later.id)?.reached ?? 0),
      ),
    }));

    const bySource = await tx
      .select({
        name: sql<string>`coalesce(${leadSources.name}, 'Not recorded')`,
        created: sql<number>`count(*)::int`,
        won: sql<number>`count(*) filter (where ${opportunities.status} = 'won')::int`,
        lost: sql<number>`count(*) filter (where ${opportunities.status} = 'lost')::int`,
      })
      .from(opportunities)
      .leftJoin(
        leadSources,
        and(
          eq(leadSources.tenantId, opportunities.tenantId),
          eq(leadSources.id, opportunities.sourceId),
        ),
      )
      .where(and(...live(ctx), scope, within(opportunities.createdAt)))
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`);

    const byOwner = await tx
      .select({
        name: sql<string>`coalesce(${owners.fullName}, 'Unassigned')`,
        created: sql<number>`count(*) filter (where ${opportunities.createdAt} >= ${at(since)} and ${opportunities.createdAt} < ${at(until)})::int`,
        won: sql<number>`count(*) filter (where ${opportunities.status} = 'won' and ${opportunities.closedAt} >= ${at(since)} and ${opportunities.closedAt} < ${at(until)})::int`,
        value: sql<string>`coalesce(sum(${opportunities.amount}) filter (where ${opportunities.status} = 'won' and ${opportunities.closedAt} >= ${at(since)} and ${opportunities.closedAt} < ${at(until)}), 0)::text`,
      })
      .from(opportunities)
      .leftJoin(owners, eq(owners.id, opportunities.ownerUserId))
      .where(and(...live(ctx), scope))
      .groupBy(sql`1`)
      .orderBy(sql`3 desc, 2 desc`);

    const timeRows = await tx
      .select({
        stageId: stageHistory.stageId,
        avgDays: sql<number>`coalesce(round(avg(extract(epoch from (coalesce(${stageHistory.exitedAt}, now()) - ${stageHistory.enteredAt})) / 86400)::numeric, 1), 0)::float`,
        visits: sql<number>`count(*)::int`,
      })
      .from(stageHistory)
      .innerJoin(
        opportunities,
        and(
          eq(opportunities.tenantId, stageHistory.tenantId),
          eq(opportunities.id, stageHistory.opportunityId),
        ),
      )
      .where(
        and(
          ...live(ctx),
          scope,
          isNull(stageHistory.opportunityItemId),
          within(stageHistory.enteredAt),
        ),
      )
      .groupBy(stageHistory.stageId);

    const taskScope = scopeFilter(ctx, 'reports.view', { ownerUserId: tasks.assignedTo });
    const [followUp] = await tx
      .select({
        onTime: sql<number>`count(*) filter (where ${tasks.status} = 'completed' and ${tasks.completedAt} <= ${tasks.dueAt})::int`,
        late: sql<number>`count(*) filter (where ${tasks.status} = 'completed' and ${tasks.completedAt} > ${tasks.dueAt})::int`,
        open: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.dueAt} >= now())::int`,
        overdue: sql<number>`count(*) filter (where ${tasks.status} = 'open' and ${tasks.dueAt} < now())::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.tenantId, ctx.tenantId),
          isNull(tasks.deletedAt),
          taskScope,
          within(tasks.dueAt),
        ),
      );

    const actors = alias(users, 'actors');
    const activityByUser = await tx
      .select({
        name: sql<string>`coalesce(${actors.fullName}, 'System')`,
        calls: sql<number>`count(*) filter (where ${activities.type} = 'call')::int`,
        emails: sql<number>`count(*) filter (where ${activities.type} = 'email')::int`,
        meetings: sql<number>`count(*) filter (where ${activities.type} = 'meeting')::int`,
        notes: sql<number>`count(*) filter (where ${activities.type} in ('note', 'message'))::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(activities)
      .innerJoin(actors, eq(actors.id, activities.actorUserId))
      .where(
        and(
          eq(activities.tenantId, ctx.tenantId),
          isNull(activities.deletedAt),
          within(activities.occurredAt),
          sql`${activities.type} in ('call', 'email', 'meeting', 'note', 'message')`,
          scopeFilter(ctx, 'reports.view', { ownerUserId: activities.actorUserId }),
        ),
      )
      .groupBy(sql`1`)
      .orderBy(sql`6 desc`);

    const lostRows = await tx
      .select({
        name: sql<string>`coalesce(${lostReasons.name}, 'Unknown')`,
        count: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .leftJoin(
        lostReasons,
        and(
          eq(lostReasons.tenantId, opportunities.tenantId),
          eq(lostReasons.id, opportunities.lostReasonId),
        ),
      )
      .where(
        and(...live(ctx), scope, eq(opportunities.status, 'lost'), within(opportunities.closedAt)),
      )
      .groupBy(sql`1`)
      .orderBy(sql`2 desc`);

    return {
      showMoney,
      currency: ctx.tenant.currency,
      funnel,
      bySource,
      byOwner: byOwner.map((row) => ({ ...row, value: showMoney ? row.value : '' })),
      timeInStage: pipeline.stages
        .filter((stage) => stage.isActive && stage.category === 'open')
        .map((stage) => {
          const row = timeRows.find((candidate) => candidate.stageId === stage.id);
          return { stage: stage.name, avgDays: row?.avgDays ?? 0, visits: row?.visits ?? 0 };
        }),
      followUp: followUp ?? { onTime: 0, late: 0, open: 0, overdue: 0 },
      activityByUser,
      lostReasons: lostRows,
    };
  });
}
