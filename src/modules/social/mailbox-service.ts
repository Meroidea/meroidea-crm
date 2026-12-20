import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { emailMailboxes, socialAccounts } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { enforceRateLimit } from '@/server/rate-limit';

import { readCredentials, storeCredentials } from './credentials';
import { checkMailbox, MailboxError, type MailboxServer } from './mailbox-client';
import { syncMailbox } from './mailbox-sync';
import { inboxDomain } from './providers/resend';
import type { MailboxConnectInput, MailboxUpdateInput } from './schemas';

/*
 * A business's own mailbox in Email (ADR-117): Meroidea signs in to its IMAP server to read new
 * mail into threads and sends replies through its SMTP server, with an app password sealed like
 * any account token. Setting one up needs social.manage and the email channel; the password is
 * checked against both servers before anything is stored, and never shown again.
 */

function pgCode(error: unknown): string | undefined {
  return (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code;
}

/** A failed sign-in, told against the field the person can fix. */
function refused(error: MailboxError): AppError {
  const field = error.kind === 'login' ? 'password' : error.kind === 'address' ? 'imapHost' : null;
  return new AppError(
    'VALIDATION',
    error.message,
    field ? { [field]: [error.message] } : undefined,
  );
}

/**
 * Each check signs in to two servers the person named: a small hourly allowance per person keeps
 * the form from being used to try passwords or probe mail servers.
 */
async function limitChecks(ctx: TenantContext): Promise<void> {
  await enforceRateLimit(
    {
      bucket: `mailbox-check:${ctx.tenantId}`,
      subject: ctx.userId,
      limit: 10,
      windowSeconds: 3600,
    },
    'Too many mailbox checks in the last hour. Try again later.',
  );
}

async function check(server: MailboxServer, password: string): Promise<void> {
  try {
    await checkMailbox(server, password);
  } catch (error) {
    if (error instanceof MailboxError) throw refused(error);
    throw new AppError('VALIDATION', 'The mail servers could not be reached. Check the details.');
  }
}

export async function connectMailbox(
  ctx: TenantContext,
  input: MailboxConnectInput,
): Promise<{ id: string; address: string }> {
  requirePermission(ctx, 'social.manage');
  const domain = inboxDomain();
  if (domain && input.address.endsWith(`@${domain}`)) {
    const message = 'That address is already a Meroidea inbox.';
    throw new AppError('VALIDATION', message, { address: [message] });
  }
  const server: MailboxServer = {
    imapHost: input.imapHost,
    imapPort: input.imapPort,
    smtpHost: input.smtpHost,
    smtpPort: input.smtpPort,
    username: input.username,
  };
  await limitChecks(ctx);
  await check(server, input.password);
  try {
    return await withRls(ctx, async (tx) => {
      const [created] = await tx
        .insert(socialAccounts)
        .values({
          tenantId: ctx.tenantId,
          platform: 'email',
          externalId: input.address,
          name: input.name,
          username: input.address,
          connectedBy: ctx.userId,
        })
        .returning({ id: socialAccounts.id });
      if (!created) throw new AppError('INTERNAL', 'The mailbox could not be connected.');
      await tx.insert(emailMailboxes).values({
        accountId: created.id,
        tenantId: ctx.tenantId,
        ...server,
        createdBy: ctx.userId,
      });
      await storeCredentials(tx, ctx.tenantId, created.id, {
        accessToken: input.password,
        accessExpiresAt: null,
        refreshToken: null,
        refreshExpiresAt: null,
      });
      await tx.execute(
        sql`select app.social_set_account_settings(${created.id}::uuid, ${JSON.stringify({
          createLeadForUnknown: input.createLeadForUnknown,
        })}::jsonb)`,
      );
      // The servers and the sign-in name, never the password or the address.
      await audit(tx, ctx, {
        action: 'create',
        entityType: 'social_account',
        entityId: created.id,
        context: {
          platform: 'email',
          mailbox: true,
          imapHost: server.imapHost,
          smtpHost: server.smtpHost,
        },
      });
      return { id: created.id, address: input.address };
    });
  } catch (error) {
    const code = pgCode(error);
    if (code === '23505') {
      // One live business per address: never say which business has it.
      const message = 'That mailbox is already connected.';
      throw new AppError('DUPLICATE', message, { address: [message] });
    }
    if (code === '42501') {
      throw new AppError('FORBIDDEN', 'Email is not switched on for this business.');
    }
    throw error;
  }
}

/** New server settings or a new password; both are checked before they are saved. */
export async function updateMailbox(ctx: TenantContext, input: MailboxUpdateInput): Promise<void> {
  requirePermission(ctx, 'social.manage');
  const existing = await withRls(ctx, async (tx) => {
    const [row] = await tx
      .select({ accountId: emailMailboxes.accountId })
      .from(emailMailboxes)
      .innerJoin(
        socialAccounts,
        and(
          eq(socialAccounts.tenantId, emailMailboxes.tenantId),
          eq(socialAccounts.id, emailMailboxes.accountId),
        ),
      )
      .where(
        and(
          eq(emailMailboxes.tenantId, ctx.tenantId),
          eq(emailMailboxes.accountId, input.accountId),
          isNull(socialAccounts.disconnectedAt),
        ),
      )
      .limit(1);
    if (!row) return null;
    const credentials = await readCredentials(tx, ctx.tenantId, input.accountId);
    return { password: credentials?.accessToken ?? null };
  });
  if (!existing) throw new AppError('NOT_FOUND', 'That mailbox was not found.');
  const password = input.password ?? existing.password;
  if (!password) {
    const message = 'Enter the app password.';
    throw new AppError('VALIDATION', message, { password: [message] });
  }
  const server: MailboxServer = {
    imapHost: input.imapHost,
    imapPort: input.imapPort,
    smtpHost: input.smtpHost,
    smtpPort: input.smtpPort,
    username: input.username,
  };
  await limitChecks(ctx);
  await check(server, password);
  await withRls(ctx, async (tx) => {
    await tx
      .update(emailMailboxes)
      .set(server)
      .where(
        and(
          eq(emailMailboxes.tenantId, ctx.tenantId),
          eq(emailMailboxes.accountId, input.accountId),
        ),
      );
    if (input.password) {
      await storeCredentials(tx, ctx.tenantId, input.accountId, {
        accessToken: input.password,
        accessExpiresAt: null,
        refreshToken: null,
        refreshExpiresAt: null,
      });
    }
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'social_account',
      entityId: input.accountId,
      context: {
        platform: 'email',
        mailbox: true,
        imapHost: server.imapHost,
        smtpHost: server.smtpHost,
        password: input.password ? 'changed' : 'kept',
      },
    });
  });
}

/**
 * Reads a mailbox now. The account is first found as the person, under RLS (another business's
 * mailbox is not found); only then does the sync read it, as it would on its own schedule.
 */
export async function checkMailboxNow(
  ctx: TenantContext,
  accountId: string,
): Promise<{ stored: number; busy: boolean }> {
  requirePermission(ctx, 'social.view');
  const [row] = await withRls(ctx, (tx) =>
    tx
      .select({ accountId: emailMailboxes.accountId })
      .from(emailMailboxes)
      .where(
        and(eq(emailMailboxes.tenantId, ctx.tenantId), eq(emailMailboxes.accountId, accountId)),
      )
      .limit(1),
  );
  if (!row) throw new AppError('NOT_FOUND', 'That mailbox was not found.');
  await enforceRateLimit(
    { bucket: `mailbox-now:${accountId}`, subject: null, limit: 30, windowSeconds: 3600 },
    'This mailbox was checked many times in the last hour. Try again later.',
  );
  const result = await syncMailbox(row.accountId, { force: true });
  if (!result) return { stored: 0, busy: true };
  if (result.error) throw new AppError('CONFLICT', result.error);
  return { stored: result.stored, busy: false };
}
