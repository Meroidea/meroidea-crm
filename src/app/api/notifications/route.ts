import { toNoticeItem } from '@/modules/notifications/present';
import { listNotifications } from '@/modules/notifications/queries';
import { getTenantContext, workspaceClosedReason } from '@/server/context';

/** The signed-in person's own notices, for the panel under the bell (ADR-151). */
export async function GET() {
  const ctx = await getTenantContext();
  if (!ctx || workspaceClosedReason(ctx)) return new Response('Not found', { status: 404 });
  const items = (await listNotifications(ctx)).map((row) => toNoticeItem(ctx, row));
  return Response.json({ items }, { headers: { 'Cache-Control': 'private, no-store' } });
}
