import 'server-only';

import { z } from 'zod';

import { listFullCopies, readStored, store } from '@/server/award-store';
import { isFairWorkConfigured } from '@/server/fair-work';
import type { PlatformAdmin } from '@/server/platform';

const KEY = { awardCode: '', kind: 'last_run' } as const;
/** The run is daily, and the scheduler may start it up to an hour late. */
const OVERDUE_MS = 30 * 3_600_000;

const runShape = z.object({ failed: z.array(z.string()), reason: z.string().nullable() });

export type AwardRunStatus = {
  /** `failed` when Fair Work refused some or all of it, `overdue` when no run has happened. */
  state: 'ok' | 'failed' | 'overdue';
  /** When the last run was, or null when there has been none. */
  ranAt: Date | null;
  failed: string[];
  reason: string | null;
  /** Awards held in full, and how many the Commission lists. */
  held: number;
  listed: number;
};

/** Keeps how the daily run went. `reason` is null when everything asked for was read. */
export async function recordAwardRun(outcome: z.infer<typeof runShape>): Promise<void> {
  await store([{ ...KEY, rows: [outcome] }]);
}

/** For the platform console: null while the Fair Work key is not set, as there is nothing to say. */
export async function awardRunStatus(admin: PlatformAdmin): Promise<AwardRunStatus | null> {
  void admin;
  if (!isFairWorkConfigured()) return null;
  const [saved, copies, list] = await Promise.all([
    readStored(KEY),
    listFullCopies(),
    readStored({ awardCode: '', kind: 'awards' }),
  ]);
  const run = runShape.safeParse(saved?.rows[0]);
  const current = new Set(
    (list?.rows ?? []).flatMap((row) => (row.award_operative_to ? [] : [String(row.code)])),
  );
  const outcome = run.success ? run.data : { failed: [], reason: null };
  const ranAt = run.success ? saved!.checkedAt : null;
  return {
    ...outcome,
    ranAt,
    state:
      !ranAt || Date.now() - ranAt.getTime() > OVERDUE_MS
        ? 'overdue'
        : outcome.reason
          ? 'failed'
          : 'ok',
    held: [...current].filter((code) => copies.has(code)).length,
    listed: current.size,
  };
}
