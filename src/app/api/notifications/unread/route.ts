import { after } from 'next/server';

import { toNoticeItem } from '@/modules/notifications/present';
import { countUnread, listNotifications } from '@/modules/notifications/queries';
import { syncDueMailboxes } from '@/modules/social/mailbox-sync';
import { getTenantContext, workspaceClosedReason } from '@/server/context';

/** Enough to notice everything that arrived between two checks. */
const LATEST = 20;

/**
 * How many unread notices the signed-in person has, and the newest of them, for the bell and its
 * pop-ups (ADR-128, ADR-151).
 */
export async function GET() {
  const now = Date.now();
  const ctx = await getTenantContext();
  if (!ctx || workspaceClosedReason(ctx)) return new Response('Not found', { status: 404 });
  // Someone reading one page for a while still hears of new email: each of the business's own
  // mailboxes is read at most every two minutes, after the answer is sent (ADR-117).
  if (ctx.tenant.features.includes('email_channel')) {
    after(() =>
      syncDueMailboxes({ tenantId: ctx.tenantId, deadlineMs: 20_000 }).catch(() => undefined),
    );
  }
  const [unread, latest] = await Promise.all([countUnread(ctx), listNotifications(ctx, LATEST)]);
  return Response.json(
    {
      now,
      unread,
      latest: latest.filter((row) => row.readAt === null).map((row) => toNoticeItem(ctx, row)),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
