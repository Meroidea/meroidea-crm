import 'server-only';

import { randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import { simpleParser, type AddressObject } from 'mailparser';

import {
  emailMailboxes,
  socialAccountCredentials,
  socialAccounts,
  socialMessages,
} from '@/db/schema';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import { adminDb } from '@/server/db/admin';
import { writeSocialMedia } from '@/server/storage';

import { openCredentials } from './credentials';
import { senderVerified } from './email-auth';
import { htmlToText, isAutomated, messageIds, parseAddress } from './email-parse';
import { MailboxError, openImap, type MailboxServer } from './mailbox-client';
import { acceptedType, MAX_MEDIA_BYTES, unsafeMediaMessage, type StoredAttachment } from './media';
import { emailAlreadyStored, storeReceivedEmail, withinEmailLimits } from './webhooks';

/*
 * Reads new mail from a business's own mailbox into its Email area (ADR-117). Runs while people
 * use the app (at most every two minutes a mailbox), from "Check now" and from the daily cron:
 * no paid queue. A lease on the mailbox row keeps two runs from reading it at once.
 *
 * `adminDb` here only claims the mailbox, reads its sealed password, records where reading got
 * to and stores what arrived through `storeReceivedEmail`, the same path as Resend's inbox
 * (thread matching only by Message-ID and only from that thread's customer, sender limits,
 * contact linking only when the sender is verified).
 */

/** Messages read from one mailbox in one run; the rest wait for the next. */
const BATCH = 50;
/** On the first check, mail from this many days back is brought in. */
const FIRST_DAYS = 3;
const MAX_ATTACHMENTS = 10;
const LEASE = '5 minutes';
/** While people use the app, a mailbox is checked at most this often. */
export const CHECK_EVERY = '2 minutes';

type Claimed = MailboxServer & {
  accountId: string;
  tenantId: string;
  address: string;
  uidValidity: string | null;
  lastUid: string | null;
};

const attachmentKind = (type: string) =>
  type.startsWith('image/')
    ? 'image'
    : type.startsWith('video/')
      ? 'video'
      : type.startsWith('audio/')
        ? 'audio'
        : 'file';

async function claim(accountId: string, force: boolean): Promise<Claimed | null> {
  const rows = (await adminDb().execute(sql`
    update email_mailboxes m set sync_claimed_at = now()
    from social_accounts a
    where m.account_id = ${accountId}
      and a.tenant_id = m.tenant_id and a.id = m.account_id and a.disconnected_at is null
      and (m.sync_claimed_at is null or m.sync_claimed_at < now() - ${LEASE}::interval)
      ${force ? sql`` : sql`and (m.last_checked_at is null or m.last_checked_at < now() - ${CHECK_EVERY}::interval)`}
    returning m.account_id as "accountId", m.tenant_id as "tenantId", a.external_id as address,
      m.imap_host as "imapHost", m.imap_port as "imapPort", m.smtp_host as "smtpHost",
      m.smtp_port as "smtpPort", m.username, m.uid_validity::text as "uidValidity",
      m.last_uid::text as "lastUid"`)) as unknown as Claimed[];
  return rows[0] ?? null;
}

async function finish(
  mailbox: Claimed,
  outcome: { uidValidity?: string; lastUid?: string; error: string | null },
): Promise<void> {
  await adminDb()
    .update(emailMailboxes)
    .set({
      syncClaimedAt: null,
      lastCheckedAt: new Date(),
      lastError: outcome.error,
      ...(outcome.uidValidity !== undefined ? { uidValidity: Number(outcome.uidValidity) } : {}),
      ...(outcome.lastUid !== undefined ? { lastUid: Number(outcome.lastUid) } : {}),
    })
    .where(eq(emailMailboxes.accountId, mailbox.accountId));
}

async function passwordFor(mailbox: Claimed): Promise<string | null> {
  const [row] = await adminDb()
    .select({
      access_token_ciphertext: socialAccountCredentials.accessTokenCiphertext,
      access_expires_at: socialAccountCredentials.accessExpiresAt,
      refresh_token_ciphertext: socialAccountCredentials.refreshTokenCiphertext,
      refresh_expires_at: socialAccountCredentials.refreshExpiresAt,
    })
    .from(socialAccountCredentials)
    .where(
      and(
        eq(socialAccountCredentials.tenantId, mailbox.tenantId),
        eq(socialAccountCredentials.accountId, mailbox.accountId),
      ),
    )
    .limit(1);
  if (!row) return null;
  return openCredentials(mailbox.tenantId, mailbox.accountId, row).accessToken;
}

export type SyncResult = { stored: number; error: string | null } | null;

/** Reads one mailbox now; null when another run has it or it was checked moments ago. */
export async function syncMailbox(
  accountId: string,
  options: { force?: boolean } = {},
): Promise<SyncResult> {
  const mailbox = await claim(accountId, options.force ?? false);
  if (!mailbox) return null;
  let stored = 0;
  try {
    const password = await passwordFor(mailbox);
    if (!password) {
      await finish(mailbox, { error: 'The mailbox password is missing. Enter it again.' });
      return { stored, error: 'The mailbox password is missing. Enter it again.' };
    }
    const imap = await openImap(mailbox, password);
    try {
      const lock = await imap.getMailboxLock('INBOX');
      try {
        const status = imap.mailbox;
        if (!status) throw new MailboxError('The inbox could not be opened.', 'connect');
        const validity = String(status.uidValidity);
        // A new UIDVALIDITY means the server renumbered the inbox: start again from today.
        const fresh = mailbox.uidValidity !== validity || mailbox.lastUid === null;
        let uids: number[];
        if (fresh) {
          const since = new Date(Date.now() - FIRST_DAYS * 86_400_000);
          uids = ((await imap.search({ since }, { uid: true })) || []).sort((a, b) => a - b);
          uids = uids.slice(-BATCH);
        } else {
          const after = Number(mailbox.lastUid);
          const found = (await imap.search({ uid: `${after + 1}:*` }, { uid: true })) || [];
          uids = found
            .filter((uid) => uid > after)
            .sort((a, b) => a - b)
            .slice(0, BATCH);
        }
        let last = fresh ? Math.max(0, Number(status.uidNext) - 1) : Number(mailbox.lastUid);
        for (const uid of uids) {
          if (await readOne(imap, mailbox, validity, uid, fresh)) stored += 1;
          if (!fresh) last = Math.max(last, uid);
        }
        await finish(mailbox, { uidValidity: validity, lastUid: String(last), error: null });
      } finally {
        lock.release();
      }
    } finally {
      await imap.logout().catch(() => undefined);
    }
    return { stored, error: null };
  } catch (error) {
    const message =
      error instanceof MailboxError ? error.message : 'The mailbox could not be read just now.';
    await finish(mailbox, { error: message });
    return { stored, error: message };
  }
}

const addresses = (value: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(value) ? value : value ? [value] : [])
    .flatMap((group) => group.value)
    .map((entry) => (entry.address ?? '').toLowerCase())
    .filter(Boolean)
    .slice(0, 20);

/** Reads one message; true when it was stored. Anything refused is skipped, never retried. */
async function readOne(
  imap: Awaited<ReturnType<typeof openImap>>,
  mailbox: Claimed,
  validity: string,
  uid: number,
  earlier: boolean,
): Promise<boolean> {
  const externalId = `imap:${validity}:${uid}`;
  if (await emailAlreadyStored(mailbox.accountId, externalId)) return false;
  const head = await imap.fetchOne(String(uid), { size: true }, { uid: true });
  if (!head || (head.size ?? 0) > MAX_MEDIA_BYTES) return false;
  const message = await imap.fetchOne(String(uid), { source: true }, { uid: true });
  if (!message || !message.source) return false;

  // HTML is turned into text by our own reader below (ADR-143).
  const parsed = await simpleParser(message.source, {
    skipImageLinks: true,
    skipTextLinks: true,
    skipHtmlToText: true,
    skipTextToHtml: true,
  });
  const from = parsed.from?.value[0];
  const sender = parseAddress(from?.address ?? '').email;
  // Mail from the mailbox itself (its own sent copies, some bounces) is not a customer's.
  if (!sender || sender === mailbox.address.toLowerCase()) return false;
  if (!(await withinEmailLimits(mailbox.accountId, sender))) return false;

  const headers: Record<string, string> = {};
  const results: string[] = [];
  for (const line of parsed.headerLines) {
    const value = line.line
      .slice(line.line.indexOf(':') + 1)
      .replace(/\r?\n[ \t]+/g, ' ')
      .trim();
    if (line.key === 'authentication-results') results.push(value);
    if (!(line.key in headers)) headers[line.key] = value;
  }

  const files = parsed.attachments.slice(0, MAX_ATTACHMENTS).flatMap((file) => {
    const bytes = new Uint8Array(file.content);
    const type = acceptedType(file.contentType, bytes);
    // A customer's file is checked for hidden threats before anyone can open it (ADR-109).
    if (!type || unsafeMediaMessage(bytes, type.mimeType)) return [];
    return [{ bytes, ...type, fileName: (file.filename ?? '').slice(0, 120) }];
  });
  const attachments: StoredAttachment[] = files.map((file) => ({
    type: attachmentKind(file.mimeType),
    state: 'pending',
  }));

  const text = parsed.text?.trim() ? parsed.text : parsed.html ? htmlToText(parsed.html) : '';
  const references = [
    ...messageIds(headers.references ?? null),
    ...messageIds(headers['in-reply-to'] ?? null),
  ];
  const stored = await storeReceivedEmail(
    { id: mailbox.accountId, tenantId: mailbox.tenantId },
    {
      externalId,
      token: null,
      sender,
      fromName: from?.name?.trim() || null,
      to: addresses(parsed.to),
      cc: addresses(parsed.cc),
      subject: parsed.subject ?? null,
      text,
      messageId: parsed.messageId ?? null,
      references,
      inReplyTo: messageIds(headers['in-reply-to'] ?? null)[0] ?? null,
      verified: senderVerified(results, sender),
      automated: isAutomated(headers, sender),
      sentAt: parsed.date ?? new Date(),
      attachments,
      earlier,
    },
  );
  if (!stored) return false;
  if (files.length > 0) await storeFiles(mailbox.tenantId, stored, files);
  return true;
}

async function storeFiles(
  tenantId: string,
  stored: { id: string; conversationId: string },
  files: { bytes: Uint8Array; mimeType: string; ext: string; fileName: string }[],
): Promise<void> {
  const next: StoredAttachment[] = [];
  for (const [index, file] of files.entries()) {
    const path = `${tenantId}/social/${stored.conversationId}/${stored.id}/${index}-${randomUUID()}.${file.ext}`;
    try {
      await writeSocialMedia(path, file.bytes, file.mimeType);
      next.push({
        type: attachmentKind(file.mimeType),
        state: 'stored',
        storagePath: path,
        mimeType: file.mimeType,
        size: file.bytes.byteLength,
        ...(file.fileName ? { fileName: file.fileName } : {}),
      });
    } catch {
      next.push({ type: attachmentKind(file.mimeType), state: 'failed' });
    }
  }
  await adminDb()
    .update(socialMessages)
    .set({ attachments: next })
    .where(and(eq(socialMessages.tenantId, tenantId), eq(socialMessages.id, stored.id)));
}

/** Mailboxes of one business (or all) due a check; each is read in turn until the deadline. */
export async function syncDueMailboxes(
  options: { tenantId?: string; deadlineMs?: number } = {},
): Promise<{ checked: number; stored: number }> {
  const stopAt = Date.now() + (options.deadlineMs ?? 20_000);
  const due = await adminDb()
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
        isNull(socialAccounts.disconnectedAt),
        options.tenantId ? eq(emailMailboxes.tenantId, options.tenantId) : undefined,
        sql`(${emailMailboxes.lastCheckedAt} is null or ${emailMailboxes.lastCheckedAt} < now() - ${CHECK_EVERY}::interval)`,
        sql`app.feature_enabled(${emailMailboxes.tenantId}, 'email_channel')`,
        // A suspended business, or one not yet open, is left alone until it is open again.
        sql`exists (select 1 from tenants t where t.id = ${emailMailboxes.tenantId}
          and t.status::text in (${sql.join(
            OPEN_TENANT_STATUSES.map((status) => sql`${status}`),
            sql`, `,
          )}))`,
      ),
    )
    .orderBy(sql`${emailMailboxes.lastCheckedAt} asc nulls first`)
    .limit(options.tenantId ? 5 : 100);
  let checked = 0;
  let stored = 0;
  for (const row of due) {
    if (Date.now() > stopAt) break;
    const result = await syncMailbox(row.accountId).catch(() => null);
    if (result) {
      checked += 1;
      stored += result.stored;
    }
  }
  return { checked, stored };
}
