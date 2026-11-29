import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedDateToInstant } from '@/lib/dates';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

/**
 * Stock valuation and movement for a period (ADR-096). Quantities and values are worked out in
 * the database, whose numeric arithmetic is exact, and rounded to cents only at the end.
 *
 * Stock is not linked to the books yet, so this values what is on hand at each item's recorded
 * unit cost (the "cost" basis), and estimates the cost of what was used the same way. The cost of
 * goods sold in the Profit and Loss remains the accounting figure; this is the stock count behind
 * it, for stocktakes and for choosing a trading stock value at year end.
 */

export type StockMovementRow = {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  category: string | null;
  unitCost: string | null;
  opening: string;
  received: string;
  used: string;
  wasted: string;
  /** Corrections and stocktakes, net. */
  adjustments: string;
  closing: string;
  /** What went without being used: wasted, plus stock found missing at corrections and stocktakes. */
  shrinkage: string;
  closingValue: string | null;
  usedValue: string | null;
  shrinkageValue: string | null;
  /** Weighted average cost of what was received with a cost in the period. */
  averageReceivedCost: string | null;
};

export type StockValuation = {
  from: string;
  to: string;
  rows: StockMovementRow[];
  closingValue: string;
  usedValue: string;
  shrinkageValue: string;
  /** Items holding stock without a recorded cost: left out of the values. */
  uncosted: number;
};

export async function stockValuation(
  ctx: TenantContext,
  from: string,
  to: string,
): Promise<StockValuation> {
  requirePermission(ctx, 'inventory.view');
  const start = zonedDateToInstant(ctx.tenant.timezone, from).toISOString();
  // The period ends where the day after `to` starts, at local midnight (daylight saving included).
  const next = new Date(`${to}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const endInstant = zonedDateToInstant(ctx.tenant.timezone, next.toISOString().slice(0, 10));

  const rows = (await withRls(ctx, (tx) =>
    tx.execute(sql`
      with sums as (
        select m.item_id,
               coalesce(sum(m.quantity_delta) filter (where m.occurred_at < ${start}::timestamptz), 0)
                 as opening,
               coalesce(sum(m.quantity_delta) filter (where m.type = 'received'
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz), 0)
                 as received,
               coalesce(-sum(m.quantity_delta) filter (where m.type = 'used'
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz), 0)
                 as used,
               coalesce(-sum(m.quantity_delta) filter (where m.type = 'wasted'
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz), 0)
                 as wasted,
               coalesce(sum(m.quantity_delta) filter (where m.type in ('adjusted', 'stocktake')
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz), 0)
                 as adjustments,
               coalesce(-sum(m.quantity_delta) filter (where m.type in ('adjusted', 'stocktake')
                 and m.quantity_delta < 0
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz), 0)
                 as missing,
               sum(m.quantity_delta * m.unit_cost) filter (where m.type = 'received' and m.unit_cost is not null
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz)
                 as received_cost,
               sum(m.quantity_delta) filter (where m.type = 'received' and m.unit_cost is not null
                 and m.occurred_at >= ${start}::timestamptz and m.occurred_at < ${endInstant.toISOString()}::timestamptz)
                 as received_costed
        from inventory_movements m
        where m.tenant_id = ${ctx.tenantId} and m.occurred_at < ${endInstant.toISOString()}::timestamptz
        group by m.item_id
      )
      select i.id, i.name, i.sku, i.unit, c.name as category, i.unit_cost::text as "unitCost",
             s.opening::text as opening, s.received::text as received, s.used::text as used,
             s.wasted::text as wasted, s.adjustments::text as adjustments,
             (s.opening + s.received - s.used - s.wasted + s.adjustments)::text as closing,
             (s.wasted + s.missing)::text as shrinkage,
             round((s.opening + s.received - s.used - s.wasted + s.adjustments) * i.unit_cost, 2)::text
               as "closingValue",
             round(s.used * i.unit_cost, 2)::text as "usedValue",
             round((s.wasted + s.missing) * i.unit_cost, 2)::text as "shrinkageValue",
             case when s.received_costed > 0
                  then round(s.received_cost / s.received_costed, 4)::text end as "averageReceivedCost"
      from sums s
      join inventory_items i on i.tenant_id = ${ctx.tenantId} and i.id = s.item_id
      left join inventory_categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
      where i.deleted_at is null
      order by c.name nulls last, i.name
      limit 5000`),
  )) as unknown as StockMovementRow[];

  const cents = (value: string | null) => {
    if (!value) return 0n;
    const negative = value.startsWith('-');
    const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
    const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
    return negative ? -amount : amount;
  };
  const text = (amount: bigint) => {
    const negative = amount < 0n;
    const size = negative ? -amount : amount;
    return `${negative ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`;
  };
  const total = (key: 'closingValue' | 'usedValue' | 'shrinkageValue') =>
    text(rows.reduce((sum, row) => sum + cents(row[key]), 0n));
  return {
    from,
    to,
    rows,
    closingValue: total('closingValue'),
    usedValue: total('usedValue'),
    shrinkageValue: total('shrinkageValue'),
    uncosted: rows.filter((row) => row.unitCost === null && Number(row.closing) !== 0).length,
  };
}
