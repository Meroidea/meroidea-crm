import 'server-only';

import { and, eq, sql } from 'drizzle-orm';

import { awardData } from '@/db/schema';
import { adminDb } from '@/server/db/admin';

/**
 * Our copy of the Fair Work Commission's published rows (ADR-140). It is the same public data for
 * every business and belongs to none of them, which is why it is reached outside a tenant's RLS
 * session: nobody signed in has any right on the table, so nobody can put a wrong rate in it.
 */
export type AwardDataKind =
  'awards' | 'pay_rates' | 'penalties' | 'wage_allowances' | 'expense_allowances' | 'full_copy';
export type AwardDataKey = { awardCode: string; kind: AwardDataKind; itemKey?: string };
export type StoredRows = { rows: Record<string, unknown>[]; checkedAt: Date };

const at = ({ awardCode, kind, itemKey = '' }: AwardDataKey) =>
  and(eq(awardData.awardCode, awardCode), eq(awardData.kind, kind), eq(awardData.itemKey, itemKey));

export async function readStored(key: AwardDataKey): Promise<StoredRows | null> {
  const [row] = await adminDb()
    .select({ rows: awardData.rows, checkedAt: awardData.checkedAt })
    .from(awardData)
    .where(at(key))
    .limit(1);
  return row ?? null;
}

export async function store(
  items: (AwardDataKey & { rows: Record<string, unknown>[] })[],
): Promise<void> {
  // A large award has over a hundred sets of penalty rates, so they go in batches.
  for (let start = 0; start < items.length; start += 50) {
    await adminDb()
      .insert(awardData)
      .values(
        items.slice(start, start + 50).map(({ awardCode, kind, itemKey = '', rows }) => ({
          awardCode,
          kind,
          itemKey,
          rows,
        })),
      )
      .onConflictDoUpdate({
        target: [awardData.awardCode, awardData.kind, awardData.itemKey],
        set: { rows: sql`excluded.rows`, checkedAt: sql`now()` },
      });
  }
}

/** Replaces everything held for an award with a complete new copy, or leaves the old one whole. */
export async function replaceAward(
  awardCode: string,
  items: (AwardDataKey & { rows: Record<string, unknown>[] })[],
): Promise<void> {
  await adminDb().transaction(async (tx) => {
    await tx.delete(awardData).where(eq(awardData.awardCode, awardCode));
    for (let start = 0; start < items.length; start += 50) {
      await tx.insert(awardData).values(items.slice(start, start + 50));
    }
  });
}

/** The Commission says nothing in this award has changed, so our copy is as good as new. */
export async function markChecked(awardCode: string): Promise<void> {
  await adminDb()
    .update(awardData)
    .set({ checkedAt: sql`now()` })
    .where(and(eq(awardData.awardCode, awardCode), sql`${awardData.kind} <> 'full_copy'`));
}

export async function listFullCopies(): Promise<Map<string, { modified: string; at: Date }>> {
  const rows = await adminDb()
    .select({
      awardCode: awardData.awardCode,
      rows: awardData.rows,
      checkedAt: awardData.checkedAt,
    })
    .from(awardData)
    .where(eq(awardData.kind, 'full_copy'));
  return new Map(
    rows.map((row) => [
      row.awardCode,
      { modified: String(row.rows[0]?.modified ?? ''), at: row.checkedAt },
    ]),
  );
}
