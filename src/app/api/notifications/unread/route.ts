import { countUnread } from '@/modules/notifications/queries';
import { getTenantContext, workspaceClosedReason } from '@/server/context';

/** How many unread notices the signed-in person has, for the bell (ADR-128). A number only. */
export async function GET() {
  const ctx = await getTenantContext();
  if (!ctx || workspaceClosedReason(ctx)) return new Response('Not found', { status: 404 });
  return Response.json(
    { unread: await countUnread(ctx) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
