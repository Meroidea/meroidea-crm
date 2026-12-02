import 'server-only';

import { and, eq, sql } from 'drizzle-orm';

import { socialAccounts, socialConversations } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { removeSocialMedia } from '@/server/storage';

/*
 * Deleting customers' messages for good (ADR-108), so the privacy policy's and the data
 * deletion page's promises are real: a customer can ask the business to erase their messages,
 * and a business can erase everything a platform account brought in. Both need `social.manage`
 * and run through the database functions `app.social_purge_conversation` and
 * `app.social_purge_account`, which check the permission again. Email threads keep their own
 * Bin (ADR-093). Files are removed from storage after the rows are committed: a file whose row
 * is gone can only be orphaned, never shown.
 */

function pgCode(error: unknown): string | undefined {
  const own = (error as { code?: string }).code;
  return own ?? (error as { cause?: { code?: string } }).cause?.code;
}

/** Deletes one conversation, its messages, notes and files. A linked ticket stays. */
export async function deleteConversation(
  ctx: TenantContext,
  conversationId: string,
): Promise<{ deleted: true }> {
  requirePermission(ctx, 'social.manage');
  const paths = await withRls(ctx, async (tx) => {
    const [row] = await tx
      .select({ platform: socialAccounts.platform })
      .from(socialConversations)
      .innerJoin(
        socialAccounts,
        and(
          eq(socialAccounts.tenantId, socialConversations.tenantId),
          eq(socialAccounts.id, socialConversations.accountId),
        ),
      )
      .where(
        and(
          eq(socialConversations.tenantId, ctx.tenantId),
          eq(socialConversations.id, conversationId),
        ),
      )
      .limit(1);
    if (!row) throw new AppError('NOT_FOUND', 'That conversation was not found.');
    if (row.platform === 'email') {
      throw new AppError('VALIDATION', 'Delete an email from the Email area: it goes to the Bin.');
    }
    let rows: { path: string }[];
    try {
      rows = (await tx.execute(
        sql`select path from app.social_purge_conversation(${conversationId}::uuid) as path`,
      )) as unknown as { path: string }[];
    } catch (error) {
      if (pgCode(error) === 'P0002') {
        throw new AppError('NOT_FOUND', 'That conversation was not found.');
      }
      throw error;
    }
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'social_conversation',
      entityId: conversationId,
      context: { permanent: true, platform: row.platform },
    });
    return rows.map((item) => item.path);
  });
  if (paths.length > 0) await removeSocialMedia(paths);
  return { deleted: true };
}

/**
 * Deletes everything a disconnected account brought in: its conversations with their messages,
 * notes and files, its WhatsApp templates and live chat visitors, and the account itself.
 * Refused while the account is connected, so nothing new arrives halfway through.
 */
export async function deleteAccountData(
  ctx: TenantContext,
  accountId: string,
): Promise<{ conversations: number }> {
  requirePermission(ctx, 'social.manage');
  const result = await withRls(ctx, async (tx) => {
    const [account] = await tx
      .select({
        platform: socialAccounts.platform,
        // Written out in full: Drizzle leaves a one-table select's columns unqualified, which
        // inside the subquery would bind to the inner table.
        conversations: sql<number>`(select count(*)::int from public.social_conversations c
          where c.tenant_id = social_accounts.tenant_id and c.account_id = social_accounts.id)`,
      })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.tenantId, ctx.tenantId), eq(socialAccounts.id, accountId)))
      .limit(1);
    if (!account || account.platform === 'email') {
      throw new AppError('NOT_FOUND', 'That account was not found.');
    }
    let rows: { path: string }[];
    try {
      rows = (await tx.execute(
        sql`select path from app.social_purge_account(${accountId}::uuid) as path`,
      )) as unknown as { path: string }[];
    } catch (error) {
      const code = pgCode(error);
      if (code === 'P0002') throw new AppError('NOT_FOUND', 'That account was not found.');
      if (code === '55000') {
        throw new AppError('CONFLICT', 'Disconnect the account first, then delete its data.');
      }
      throw error;
    }
    await audit(tx, ctx, {
      action: 'delete',
      entityType: 'social_account',
      entityId: accountId,
      context: {
        permanent: true,
        platform: account.platform,
        conversations: account.conversations,
      },
    });
    return { paths: rows.map((item) => item.path), conversations: account.conversations };
  });
  if (result.paths.length > 0) await removeSocialMedia(result.paths);
  return { conversations: result.conversations };
}
