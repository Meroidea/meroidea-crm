import 'server-only';

import { formatMoney } from '@/lib/format';
import { getTicketCounts } from '@/modules/helpdesk/queries';
import { getInventorySummary } from '@/modules/inventory/queries';
import { getInvoiceTotals } from '@/modules/invoices/queries';
import { countQuotes } from '@/modules/quotes/queries';
import { getReviewSummary } from '@/modules/reviews/queries';
import { countTasks } from '@/modules/tasks/queries';
import { listLeaveRequests } from '@/modules/timeoff/queries';
import { hasPermission, type TenantContext } from '@/server/context';

const some = (count: number, one: string, many = `${one}s`) =>
  count > 0 ? [`${count} ${count === 1 ? one : many}`] : [];

/**
 * What needs attention in the business, as one person may see it (ADR-148). Read with the
 * reader's own permissions and scope, so a summary for the team never shows someone the money.
 * Grants already leave out whatever is switched off.
 */
export async function businessSummary(ctx: TenantContext): Promise<string[]> {
  const parts = await Promise.all([
    hasPermission(ctx, 'tasks.view')
      ? countTasks(ctx, {}).then((tasks) => [
          ...some(tasks.overdue, 'overdue task'),
          ...some(tasks.today, 'task due today', 'tasks due today'),
        ])
      : [],
    hasPermission(ctx, 'invoices.manage')
      ? getInvoiceTotals(ctx).then((totals) => [
          ...(Number(totals.overdue) > 0
            ? [`${formatMoney(totals.overdue, ctx.tenant.currency)} overdue from customers`]
            : []),
          ...(Number(totals.outstanding) > 0
            ? [`${formatMoney(totals.outstanding, ctx.tenant.currency)} owed in all`]
            : []),
        ])
      : [],
    hasPermission(ctx, 'quotes.view')
      ? countQuotes(ctx).then((quotes) =>
          some(quotes.open, 'quote waiting for an answer', 'quotes waiting for an answer'),
        )
      : [],
    hasPermission(ctx, 'tickets.work')
      ? getTicketCounts(ctx).then((tickets) => some(tickets.open, 'open ticket'))
      : [],
    hasPermission(ctx, 'inventory.view')
      ? getInventorySummary(ctx).then((stock) =>
          some(stock.low, 'stock item running low', 'stock items running low'),
        )
      : [],
    hasPermission(ctx, 'timeoff.manage')
      ? listLeaveRequests(ctx, { scope: 'everyone', statuses: ['pending'] }).then((requests) =>
          some(requests.length, 'leave request to answer', 'leave requests to answer'),
        )
      : [],
    hasPermission(ctx, 'reviews.view')
      ? getReviewSummary(ctx).then((reviews) =>
          some(reviews.waiting, 'review to read', 'reviews to read'),
        )
      : [],
  ]);
  return parts.flat();
}
