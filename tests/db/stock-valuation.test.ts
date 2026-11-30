import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addDaysToDate, zonedToday } from '@/lib/dates';
import { createItemSchema, recordMovementSchema } from '@/modules/inventory/schemas';
import { createItem, recordMovement } from '@/modules/inventory/service';
import { stockValuation } from '@/modules/inventory/valuation';
import type { TenantContext } from '@/server/context';

import { contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let alpha: { tenantId: string; ownerId: string };
let beta: { tenantId: string; ownerId: string };
let owner: TenantContext;
let outsider: TenantContext;
let today: string;

beforeAll(async () => {
  alpha = await createWorkspace('Stock Alpha', `stock-a-${stamp}@example.com`);
  beta = await createWorkspace('Stock Beta', `stock-b-${stamp}@example.com`);
  owner = await contextFor(alpha.ownerId, alpha.tenantId);
  outsider = await contextFor(beta.ownerId, beta.tenantId);
  today = zonedToday(owner.tenant.timezone);
  const { id } = await createItem(
    owner,
    createItemSchema.parse({
      name: 'Flour',
      unit: 'kg',
      category: 'Dry goods',
      unitCost: '2.00',
      openingQuantity: '10',
    }),
  );
  const move = (kind: string, quantity: string, extra: Record<string, string> = {}) =>
    recordMovement(owner, recordMovementSchema.parse({ itemId: id, kind, quantity, ...extra }));
  await move('received', '5', { unitCost: '2.50' });
  await move('used', '2.5');
  await move('wasted', '1', { note: 'Weevils' });
  // The system expects 11.5; 11 are counted.
  await move('stocktake', '11');
}, 120_000);

afterAll(async () => {
  if (alpha) await destroyWorkspace(alpha.tenantId, [alpha.ownerId]);
  if (beta) await destroyWorkspace(beta.tenantId, [beta.ownerId]);
}, 60_000);

describe('stock valuation and movement', () => {
  it('reconciles each item from opening to closing, with shrinkage and values at recorded cost', async () => {
    const report = await stockValuation(owner, today, today);
    expect(report.rows).toHaveLength(1);
    const flour = report.rows[0]!;
    expect(Number(flour.opening)).toBe(0);
    expect(Number(flour.received)).toBe(5);
    expect(Number(flour.used)).toBe(2.5);
    expect(Number(flour.wasted)).toBe(1);
    // The opening count (+10) and the stocktake (−0.5).
    expect(Number(flour.adjustments)).toBe(9.5);
    expect(Number(flour.closing)).toBe(11);
    expect(Number(flour.shrinkage)).toBe(1.5);
    // Receiving at 2.50 made that the item's cost.
    expect(flour.unitCost).toBe('2.50');
    expect(flour.closingValue).toBe('27.50');
    expect(flour.usedValue).toBe('6.25');
    expect(flour.shrinkageValue).toBe('3.75');
    expect(flour.averageReceivedCost).toBe('2.5000');
    expect(report.closingValue).toBe('27.50');
  });

  it('carries the closing quantity into a later period as its opening', async () => {
    const tomorrow = addDaysToDate(today, 1);
    const report = await stockValuation(owner, tomorrow, tomorrow);
    expect(Number(report.rows[0]?.opening)).toBe(11);
    expect(Number(report.rows[0]?.closing)).toBe(11);
    expect(Number(report.rows[0]?.received)).toBe(0);
  });

  it('shows another business nothing', async () => {
    expect((await stockValuation(outsider, today, today)).rows).toEqual([]);
  });
});
