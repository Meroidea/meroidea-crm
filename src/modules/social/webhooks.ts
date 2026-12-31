import 'server-only';

import { randomUUID } from 'node:crypto';

import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';

import {
  socialAccountCredentials,
  socialAccounts,
  socialConversations,
  socialMessages,
  socialMessageTemplates,
} from '@/db/schema';
import { adminDb } from '@/server/db/admin';
import type { Tx } from '@/server/db/with-rls';
import { serverEnv } from '@/server/env';
import { consumeRateLimit } from '@/server/rate-limit';
import { removeSocialMedia } from '@/server/storage';

import { openCredentials, sealCredentials, usableToken, type Credentials } from './credentials';
import {
  htmlToText,
  isAutomated,
  messageIds,
  newReplyToken,
  parseAddress,
  replyTokenIn,
  stripQuotedReply,
} from './email-parse';
import {
  afterInboundMessage,
  linkConversationSender,
  recordConversation,
  recordImportedConversation,
  recordMessage,
  recordReaction,
  recordReferral,
  recordUnsent,
} from './ingest';
import { fetchMetaProfile } from './providers/meta';
import {
  afterResponse,
  persistAvatar,
  persistMessageMedia,
  type MediaAccess,
  type StoredAttachment,
} from './media';
import type { MetaChangeEvent, MetaMessageEvent, MetaReceiptEvent } from './providers/meta-webhook';
import {
  fetchReceivedEmail,
  inboxDomain,
  listReceivedAttachments,
  type ResendEvent,
} from './providers/resend';
import { fetchTikTokMessages, type TikTokNotification } from './providers/tiktok';
import { ProviderError, type SocialPlatform } from './providers/types';
import { whatsappReason } from './providers/whatsapp';
import type { WhatsAppStatusEvent, WhatsAppWebhook } from './providers/whatsapp-webhook';

/*
 * The only social code that uses the privileged connection (ADR-064, rules/security.md): it runs
 * for a webhook whose Meta signature was verified, or for a TikTok notification that only
 * triggers a read through TikTok's API with the account's own token. An event is stored for the
 * one business that has the account live, and only there.
 */

async function readCredentialsAsSystem(
  tenantId: string,
  accountId: string,
): Promise<Credentials | null> {
  const [row] = await adminDb()
    .select()
    .from(socialAccountCredentials)
    .where(eq(socialAccountCredentials.accountId, accountId))
    .limit(1);
  if (!row || row.tenantId !== tenantId) return null;
  return openCredentials(tenantId, accountId, {
    access_token_ciphertext: row.accessTokenCiphertext,
    access_expires_at: row.accessExpiresAt,
    refresh_token_ciphertext: row.refreshTokenCiphertext,
    refresh_expires_at: row.refreshExpiresAt,
  });
}

async function storeRenewedCredentials(
  tenantId: string,
  accountId: string,
  credentials: Credentials,
) {
  const sealed = sealCredentials(tenantId, accountId, credentials);
  await adminDb()
    .update(socialAccountCredentials)
    .set({
      accessTokenCiphertext: sealed.access,
      accessExpiresAt: credentials.accessExpiresAt,
      refreshTokenCiphertext: sealed.refresh,
      refreshExpiresAt: credentials.refreshExpiresAt,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(socialAccountCredentials.tenantId, tenantId),
        eq(socialAccountCredentials.accountId, accountId),
      ),
    );
}

async function liveAccountFor(platform: SocialPlatform, externalId: string) {
  const [account] = await adminDb()
    .select({
      id: socialAccounts.id,
      tenantId: socialAccounts.tenantId,
      platform: socialAccounts.platform,
      externalId: socialAccounts.externalId,
      username: socialAccounts.username,
    })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.platform, platform),
        eq(socialAccounts.externalId, externalId),
        isNull(socialAccounts.disconnectedAt),
      ),
    )
    .limit(1);
  return account ?? null;
}

async function markNeedsReconnect(accountId: string, error: ProviderError) {
  await adminDb()
    .update(socialAccounts)
    .set({ status: 'needs_reconnect', lastError: error.message, updatedAt: new Date() })
    .where(eq(socialAccounts.id, accountId));
}

type LiveAccount = NonNullable<Awaited<ReturnType<typeof liveAccountFor>>>;

const refOf = (account: LiveAccount) => ({
  platform: account.platform as SocialPlatform,
  externalId: account.externalId,
  username: account.username,
});

/**
 * Stores the messages from a verified Meta webhook. Returns how many were new. The slow parts,
 * the customer's name and picture and copying media into storage, run after Meta has its answer.
 */
export async function ingestMetaEvents(events: MetaMessageEvent[]): Promise<number> {
  let stored = 0;
  const media: string[] = [];
  const named: {
    account: LiveAccount;
    conversationId: string;
    participantId: string;
    inbound: boolean;
  }[] = [];
  for (const event of events) {
    const account = await liveAccountFor(event.platform, event.accountExternalId);
    if (!account) continue;
    const scope = { tenantId: account.tenantId, accountId: account.id };
    const { conversationId, created, fresh } = await adminDb().transaction(async (tx) => {
      const conversation = await recordConversation(tx, scope, {
        externalId: null,
        participantId: event.participantId,
        participantName: null,
        participantUsername: null,
      });
      const message = await recordMessage(
        tx,
        { ...scope, conversationId: conversation.id },
        event.message,
        { countUnread: true },
      );
      if (event.referral) {
        await recordReferral(tx, scope, { conversationId: conversation.id }, event.referral);
      }
      // A new conversation is followed up once the customer's name is known (below).
      if (message && !conversation.created && event.message.direction === 'inbound') {
        await afterInboundMessage(tx, { ...scope, conversationId: conversation.id });
      }
      return { conversationId: conversation.id, created: conversation.created, fresh: message };
    });
    if (fresh) stored += 1;
    if (fresh?.hasMedia) media.push(fresh.id);
    if (created) {
      named.push({
        account,
        conversationId,
        participantId: event.participantId,
        inbound: event.message.direction === 'inbound',
      });
    }
  }
  if (media.length > 0 || named.length > 0) {
    await afterResponse(async () => {
      for (const item of named)
        await nameNewConversation(
          item.account,
          item.conversationId,
          item.participantId,
          item.inbound,
        );
      // Meta's attachment links are fetched directly; no token is needed.
      if (media.length > 0) await persistMessageMedia(adminDb(), media, null);
    });
  }
  return stored;
}

/**
 * Takes back a message its sender unsent, and deletes its saved files once that is committed.
 * Best effort for the files: nothing points at them any more, and a failure is logged.
 */
async function unsend(
  account: LiveAccount,
  unsent: { messageId: string; at: Date; direction?: 'inbound' | 'outbound' },
) {
  const scope = { tenantId: account.tenantId, accountId: account.id };
  const paths = await adminDb().transaction((tx) => recordUnsent(tx, scope, unsent));
  if (paths.length === 0) return;
  await afterResponse(async () => {
    const removed = await removeSocialMedia(paths);
    if (removed < paths.length) {
      console.error('[social] an unsent message’s files were not all deleted', {
        left: paths.length - removed,
      });
    }
  });
}

/** Reactions, unsent messages and referrals from a verified Meta webhook (ADR-128). */
export async function applyMetaChanges(changes: MetaChangeEvent[]): Promise<void> {
  for (const change of changes) {
    const account = await liveAccountFor(change.platform, change.accountExternalId);
    if (!account) continue;
    const scope = { tenantId: account.tenantId, accountId: account.id };
    if (change.kind === 'reaction') {
      await recordReaction(adminDb(), scope, change.reaction);
    } else if (change.kind === 'unsent') {
      await unsend(account, change);
    } else {
      // Only for a customer already here: a visit without a message starts no conversation.
      await recordReferral(
        adminDb(),
        scope,
        { participantId: change.participantId },
        change.referral,
      );
    }
  }
}

/** A conversation that began with a webhook gets the customer's name and picture, best effort. */
async function nameNewConversation(
  account: LiveAccount,
  conversationId: string,
  participantId: string,
  inbound: boolean,
) {
  try {
    const credentials = await readCredentialsAsSystem(account.tenantId, account.id);
    // Without them there is no name, but the message is still followed up below.
    if (credentials) {
      const profile = await fetchMetaProfile(
        refOf(account),
        credentials.accessToken,
        participantId,
      );
      await adminDb()
        .update(socialConversations)
        .set({ participantName: profile.name, participantUsername: profile.username })
        .where(eq(socialConversations.id, conversationId));
      if (profile.pictureUrl) {
        await persistAvatar(
          adminDb(),
          { id: conversationId, tenantId: account.tenantId },
          profile.pictureUrl,
        );
      }
    }
  } catch (error) {
    if (error instanceof ProviderError && error.reconnect)
      await markNeedsReconnect(account.id, error);
    // Otherwise the conversation simply shows without a name or picture.
  }
  // With the name known (or not), the customer can become a lead and get a ticket, if the
  // account is set to (ADR-068, ADR-069).
  const scope = { tenantId: account.tenantId, accountId: account.id, conversationId };
  await adminDb()
    .transaction((tx) =>
      inbound ? afterInboundMessage(tx, scope) : linkConversationSender(tx, scope),
    )
    .catch((error: unknown) => {
      console.error('[social] could not look up the sender', {
        name: error instanceof Error ? error.name : typeof error,
      });
    });
}

/**
 * Delivery and read receipts move the business's replies forward, never back: sent → delivered
 * → read. A watermark covers every reply sent up to it; Instagram names the one message seen,
 * which covers every reply before it.
 */
export async function applyMetaReceipts(receipts: MetaReceiptEvent[]): Promise<number> {
  let updated = 0;
  for (const receipt of receipts) {
    const account = await liveAccountFor(receipt.platform, receipt.accountExternalId);
    if (!account) continue;
    const [conversation] = await adminDb()
      .select({ id: socialConversations.id })
      .from(socialConversations)
      .where(
        and(
          eq(socialConversations.accountId, account.id),
          eq(socialConversations.participantId, receipt.participantId),
        ),
      )
      .limit(1);
    if (!conversation) continue;
    let upTo = receipt.watermark;
    if (!upTo && receipt.kind === 'read' && receipt.mids.length > 0) {
      const [seen] = await adminDb()
        .select({ sentAt: socialMessages.sentAt })
        .from(socialMessages)
        .where(
          and(
            eq(socialMessages.accountId, account.id),
            inArray(socialMessages.externalId, receipt.mids),
          ),
        )
        .limit(1);
      upTo = seen?.sentAt ?? null;
    }
    updated += await markReplies(account.tenantId, conversation.id, receipt.kind, {
      upTo,
      mids: receipt.kind === 'delivered' ? receipt.mids : [],
    });
  }
  return updated;
}

async function markReplies(
  tenantId: string,
  conversationId: string,
  kind: 'delivered' | 'read',
  which: { upTo: Date | null; mids: string[] },
): Promise<number> {
  if (!which.upTo && which.mids.length === 0) return 0;
  const before = kind === 'read' ? ['sent', 'delivered'] : ['sent'];
  const scope =
    which.upTo && which.mids.length > 0
      ? sql`(${lte(socialMessages.sentAt, which.upTo)} or ${inArray(socialMessages.externalId, which.mids)})`
      : which.upTo
        ? lte(socialMessages.sentAt, which.upTo)
        : inArray(socialMessages.externalId, which.mids);
  const rows = await adminDb()
    .update(socialMessages)
    .set(
      kind === 'read'
        ? {
            status: 'read',
            readAt: new Date(),
            deliveredAt: sql`coalesce(${socialMessages.deliveredAt}, now())`,
          }
        : { status: 'delivered', deliveredAt: new Date() },
    )
    .where(
      and(
        eq(socialMessages.tenantId, tenantId),
        eq(socialMessages.conversationId, conversationId),
        eq(socialMessages.direction, 'outbound'),
        inArray(socialMessages.status, before),
        scope,
      ),
    )
    .returning({ id: socialMessages.id });
  return rows.length;
}

const TIKTOK_MESSAGE_EVENTS = new Set(['im_receive_msg', 'im_send_msg']);

/** An unsigned notification may trigger at most this many reads of one conversation a minute. */
const UNVERIFIED_READS_PER_MINUTE = 6;

/**
 * A TikTok notification for one of our app's accounts. For a message, the conversation's
 * latest messages are read from TikTok with the account's token and stored: the notification's
 * own content is never trusted. Unsigned notifications are throttled, so forged ones cannot
 * spend the account's API quota. A read receipt cannot be confirmed through the API, so it is
 * applied only from a signed notification. Notifications for EEA, Swiss or UK users
 * (`im_receive_msg_eu`) cannot be read through the API and are ignored.
 */
export async function ingestTikTokNotification(
  notification: TikTokNotification,
  verified = false,
): Promise<number> {
  if (notification.appId !== serverEnv().TIKTOK_APP_ID || !notification.conversationId) return 0;
  const account = await liveAccountFor('tiktok', notification.businessId);
  if (!account) return 0;
  const conversationId = notification.conversationId;

  if (notification.event === 'im_mark_read_msg') {
    if (!verified || !notification.lastReadAt) return 0;
    const [conversation] = await adminDb()
      .select({ id: socialConversations.id })
      .from(socialConversations)
      .where(
        and(
          eq(socialConversations.accountId, account.id),
          eq(socialConversations.participantId, conversationId),
        ),
      )
      .limit(1);
    if (!conversation) return 0;
    return markReplies(account.tenantId, conversation.id, 'read', {
      upTo: notification.lastReadAt,
      mids: [],
    });
  }
  if (!TIKTOK_MESSAGE_EVENTS.has(notification.event)) return 0;
  if (
    !verified &&
    !(await consumeRateLimit({
      bucket: 'social:tiktok-unverified-read',
      subject: `${account.id}:${conversationId}`,
      limit: UNVERIFIED_READS_PER_MINUTE,
      windowSeconds: 60,
    }))
  ) {
    return 0;
  }
  const credentials = await readCredentialsAsSystem(account.tenantId, account.id);
  if (!credentials) return 0;

  let messages;
  let customerUsername: string | null = null;
  let access: MediaAccess = null;
  try {
    const usable = await usableToken('tiktok', credentials);
    if (usable.renewed) {
      await storeRenewedCredentials(account.tenantId, account.id, usable.renewed);
    }
    access = { account: refOf(account), token: usable.token };
    ({ messages, customerUsername } = await fetchTikTokMessages(
      refOf(account),
      usable.token,
      conversationId,
    ));
  } catch (error) {
    if (error instanceof ProviderError) {
      if (error.reconnect) await markNeedsReconnect(account.id, error);
      // Rate limited or unavailable: the next notification reads the conversation again.
      return 0;
    }
    throw error;
  }

  const scope = { tenantId: account.tenantId, accountId: account.id };
  const { stored, media } = await adminDb().transaction(async (tx) => {
    const conversation = await recordConversation(tx, scope, {
      externalId: conversationId,
      participantId: conversationId,
      participantName: null,
      participantUsername: customerUsername,
    });
    let count = 0;
    const withMedia: string[] = [];
    const ordered = [...messages].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
    for (const message of ordered) {
      const fresh = await recordMessage(
        tx,
        { ...scope, conversationId: conversation.id },
        message,
        {
          countUnread: true,
        },
      );
      if (!fresh) continue;
      count += 1;
      if (fresh.hasMedia) withMedia.push(fresh.id);
    }
    if (ordered.some((message) => message.direction === 'inbound') && count > 0) {
      await afterInboundMessage(tx, { ...scope, conversationId: conversation.id });
    }
    return { stored: count, media: withMedia };
  });
  if (media.length > 0) {
    await afterResponse(() => persistMessageMedia(adminDb(), media, access));
  }
  return stored;
}

/*
 * WhatsApp (ADR-066). The webhook names the business's number by id; everything is stored for
 * the one business that has that number live, and only there.
 */

type AccountCache = Map<string, LiveAccount | null>;

async function whatsappAccount(cache: AccountCache, phoneNumberId: string) {
  if (!cache.has(phoneNumberId)) {
    cache.set(phoneNumberId, await liveAccountFor('whatsapp', phoneNumberId));
  }
  return cache.get(phoneNumberId) ?? null;
}

/**
 * Copies the media of these messages into storage after Meta has its answer. WhatsApp files
 * are reached with the account's own token, read here for the purpose.
 */
async function persistWhatsAppMedia(media: Map<LiveAccount, string[]>) {
  if (media.size === 0) return;
  await afterResponse(async () => {
    for (const [account, ids] of media) {
      const credentials = await readCredentialsAsSystem(account.tenantId, account.id);
      if (!credentials) continue;
      await persistMessageMedia(adminDb(), ids, {
        account: refOf(account),
        token: credentials.accessToken,
      });
    }
  });
}

/** Stores a verified WhatsApp webhook. Returns how many messages were new. */
export async function ingestWhatsAppWebhook(webhook: WhatsAppWebhook): Promise<number> {
  const cache: AccountCache = new Map();
  const media = new Map<LiveAccount, string[]>();
  const withMedia = (account: LiveAccount, id: string) =>
    media.set(account, [...(media.get(account) ?? []), id]);
  let stored = 0;

  for (const event of webhook.messages) {
    const account = await whatsappAccount(cache, event.phoneNumberId);
    if (!account) continue;
    const scope = { tenantId: account.tenantId, accountId: account.id };
    const fresh = await adminDb().transaction(async (tx) => {
      const conversation = await recordConversation(tx, scope, {
        externalId: null,
        participantId: event.participantId,
        participantName: event.participantName,
        participantUsername: null,
        participantPhone: event.participantPhone,
      });
      const message = await recordMessage(
        tx,
        { ...scope, conversationId: conversation.id },
        event.message,
        { countUnread: event.message.direction === 'inbound' },
      );
      if (event.referral) {
        await recordReferral(tx, scope, { conversationId: conversation.id }, event.referral);
      }
      if (message && event.message.direction === 'inbound') {
        await afterInboundMessage(tx, { ...scope, conversationId: conversation.id });
      }
      return message;
    });
    if (fresh) stored += 1;
    if (fresh?.hasMedia) withMedia(account, fresh.id);
  }

  for (const change of webhook.changes) {
    const account = await whatsappAccount(cache, change.phoneNumberId);
    if (!account) continue;
    if (change.kind === 'revoke') {
      await unsend(account, {
        messageId: change.originalId,
        at: change.at,
        direction: change.direction,
      });
      continue;
    }
    await adminDb()
      .update(socialMessages)
      .set({ body: change.body })
      .where(
        and(
          eq(socialMessages.tenantId, account.tenantId),
          eq(socialMessages.accountId, account.id),
          eq(socialMessages.externalId, change.originalId),
          eq(socialMessages.direction, change.direction),
          isNull(socialMessages.unsentAt),
        ),
      );
  }

  for (const { phoneNumberId, reaction } of webhook.reactions) {
    const account = await whatsappAccount(cache, phoneNumberId);
    if (!account) continue;
    await recordReaction(
      adminDb(),
      { tenantId: account.tenantId, accountId: account.id },
      reaction,
    );
  }

  await applyWhatsAppStatuses(cache, webhook.statuses);

  for (const chunk of webhook.history) {
    const account = await whatsappAccount(cache, chunk.phoneNumberId);
    if (!account) continue;
    const scope = { tenantId: account.tenantId, accountId: account.id };
    for (const thread of chunk.threads) {
      // History is older than the connection, so it neither counts as unread nor opens
      // WhatsApp's 24 hours for a free-form reply.
      const result = await adminDb().transaction((tx) =>
        recordImportedConversation(
          tx,
          scope,
          {
            externalId: null,
            participantId: thread.participantId,
            participantName: null,
            participantUsername: null,
            participantPhone: thread.participantPhone,
            messages: thread.messages,
          },
          { opensWindow: false },
        ),
      );
      stored += result.stored;
      for (const id of result.withMedia) withMedia(account, id);
    }
    await adminDb()
      .update(socialAccounts)
      .set(
        chunk.declined
          ? { historySync: 'declined', updatedAt: new Date() }
          : {
              historySync:
                chunk.progress === 100
                  ? 'complete'
                  : sql`case when ${socialAccounts.historySync} = 'complete' then 'complete' else 'in_progress' end`,
              historyProgress: sql`greatest(coalesce(${socialAccounts.historyProgress}, 0), ${chunk.progress ?? 0})`,
              updatedAt: new Date(),
            },
      )
      .where(eq(socialAccounts.id, account.id));
  }

  for (const event of webhook.contacts) {
    const account = await whatsappAccount(cache, event.phoneNumberId);
    if (!account) continue;
    // The business's own names for customers it already has conversations with.
    for (const contact of event.contacts.slice(0, 5000)) {
      await adminDb()
        .update(socialConversations)
        .set({ participantName: contact.name, updatedAt: new Date() })
        .where(
          and(
            eq(socialConversations.tenantId, account.tenantId),
            eq(socialConversations.accountId, account.id),
            eq(socialConversations.participantPhone, contact.phone),
            isNull(socialConversations.participantName),
          ),
        );
    }
  }

  for (const update of webhook.templates) {
    // The template belongs to the WhatsApp Business Account of one or more live numbers.
    await adminDb()
      .update(socialMessageTemplates)
      .set({ status: update.status, reason: update.reason, updatedAt: new Date() })
      .where(
        and(
          eq(socialMessageTemplates.externalId, update.templateId),
          inArray(
            socialMessageTemplates.accountId,
            adminDb()
              .select({ id: socialAccounts.id })
              .from(socialAccounts)
              .where(
                and(
                  eq(socialAccounts.platform, 'whatsapp'),
                  eq(socialAccounts.providerBusinessId, update.wabaId),
                  isNull(socialAccounts.disconnectedAt),
                ),
              ),
          ),
        ),
      );
  }

  await persistWhatsAppMedia(media);
  return stored;
}

/**
 * Moves the business's WhatsApp messages forward as WhatsApp reports them: delivered, read, or
 * failed with the reason in words the business can act on (a closed reply window, billing).
 * Never backwards: a late "delivered" does not undo "read".
 */
async function applyWhatsAppStatuses(cache: AccountCache, statuses: WhatsAppStatusEvent[]) {
  for (const status of statuses) {
    if (status.status === 'sent') continue;
    const account = await whatsappAccount(cache, status.phoneNumberId);
    if (!account) continue;
    const before =
      status.status === 'delivered'
        ? ['sent']
        : status.status === 'read'
          ? ['sent', 'delivered']
          : ['sending', 'sent', 'delivered'];
    const set =
      status.status === 'delivered'
        ? { status: 'delivered', deliveredAt: status.at }
        : status.status === 'read'
          ? {
              status: 'read',
              readAt: status.at,
              deliveredAt: sql`coalesce(${socialMessages.deliveredAt}, ${status.at.toISOString()}::timestamptz)`,
            }
          : {
              status: 'failed',
              error:
                whatsappReason(status.errorCode) ??
                status.errorTitle ??
                'WhatsApp could not deliver this message.',
            };
    await adminDb()
      .update(socialMessages)
      .set(set)
      .where(
        and(
          eq(socialMessages.tenantId, account.tenantId),
          eq(socialMessages.accountId, account.id),
          eq(socialMessages.externalId, status.messageId),
          eq(socialMessages.direction, 'outbound'),
          inArray(socialMessages.status, before),
        ),
      );
  }
}

/* ------------------------------------------------------------------------------- email */

/** How many messages one sender may put into one inbox an hour, and an inbox may take an hour. */
const EMAIL_SENDER_HOURLY = 60;
const EMAIL_INBOX_HOURLY = 2000;
/** The longest message kept; anything past it is cut with a note. */
const EMAIL_MAX_CHARS = 20_000;
/** Attachments copied from one email at most. */
const EMAIL_MAX_ATTACHMENTS = 10;

/**
 * An inbox on the platform's own domain, not a business's own mailbox (ADR-117): a mailbox's
 * mail arrives only by IMAP from that mailbox, never through Resend, so nobody can reach its
 * threads by sending to the platform.
 */
const notMailbox = sql`not exists (select 1 from email_mailboxes m where m.account_id = ${socialAccounts.id})`;

async function liveEmailAccountFor(addresses: string[]) {
  const wanted = [...new Set(addresses.map((raw) => parseAddress(raw).email).filter(Boolean))];
  if (wanted.length === 0) return null;
  const [account] = await adminDb()
    .select({
      id: socialAccounts.id,
      tenantId: socialAccounts.tenantId,
      platform: socialAccounts.platform,
      externalId: socialAccounts.externalId,
      username: socialAccounts.username,
    })
    .from(socialAccounts)
    .where(
      and(
        eq(socialAccounts.platform, 'email'),
        inArray(socialAccounts.externalId, wanted as string[]),
        isNull(socialAccounts.disconnectedAt),
        notMailbox,
      ),
    )
    .limit(1);
  return account ?? null;
}

/**
 * The conversation a received email belongs to (ADR-070): the thread whose own reply address it
 * was sent to, else the thread holding a message it answers (In-Reply-To / References); in both
 * cases only when it comes from that thread's customer, so nobody can write into someone else's
 * thread. Otherwise null: it starts a new one.
 */
async function emailThreadFor(
  tx: Tx,
  account: { id: string; tenantId: string },
  input: { token: string | null; references: string[]; sender: string },
): Promise<string | null> {
  if (input.token) {
    const [byToken] = await tx
      .select({ id: socialConversations.id, email: socialConversations.participantEmail })
      .from(socialConversations)
      .where(
        and(
          eq(socialConversations.tenantId, account.tenantId),
          eq(socialConversations.accountId, account.id),
          eq(socialConversations.replyToken, input.token),
        ),
      )
      .limit(1);
    if (byToken && byToken.email === input.sender) return byToken.id;
  }
  if (input.references.length > 0) {
    const [byHeader] = await tx
      .select({ id: socialConversations.id })
      .from(socialMessages)
      .innerJoin(
        socialConversations,
        and(
          eq(socialConversations.tenantId, socialMessages.tenantId),
          eq(socialConversations.id, socialMessages.conversationId),
        ),
      )
      .where(
        and(
          eq(socialMessages.tenantId, account.tenantId),
          eq(socialMessages.accountId, account.id),
          inArray(socialMessages.emailMessageId, input.references.slice(-50)),
          eq(socialConversations.participantEmail, input.sender),
        ),
      )
      .orderBy(desc(socialMessages.sentAt))
      .limit(1);
    if (byHeader) return byHeader.id;
  }
  return null;
}

const attachmentKind = (type: string | null | undefined) =>
  type?.startsWith('image/')
    ? 'image'
    : type?.startsWith('video/')
      ? 'video'
      : type?.startsWith('audio/')
        ? 'audio'
        : 'file';

/**
 * Stores an email Resend received for an inbox, from a verified webhook (ADR-070). Its words,
 * headers and sender checks are read from Resend's API; its attachments are copied into the
 * private bucket after Resend has its answer. Idempotent on Resend's email id.
 */
export async function ingestReceivedEmail(event: ResendEvent): Promise<boolean> {
  const domain = inboxDomain();
  const emailId = event.data.email_id;
  if (!domain || !emailId || !/^[A-Za-z0-9_-]{1,100}$/.test(emailId)) return false;
  const recipients = [...event.data.to, ...event.data.cc, ...event.data.received_for];
  const token = replyTokenIn(recipients, domain);

  // The inbox it was sent to: through a thread's reply address, or the inbox's own address.
  let account: Awaited<ReturnType<typeof liveEmailAccountFor>> = null;
  if (token) {
    const [threadAccount] = await adminDb()
      .select({
        id: socialAccounts.id,
        tenantId: socialAccounts.tenantId,
        platform: socialAccounts.platform,
        externalId: socialAccounts.externalId,
        username: socialAccounts.username,
      })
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
          eq(socialConversations.replyToken, token),
          eq(socialAccounts.platform, 'email'),
          isNull(socialAccounts.disconnectedAt),
          notMailbox,
        ),
      )
      .limit(1);
    account = threadAccount ?? null;
  }
  account ??= await liveEmailAccountFor(recipients);
  if (!account) return false;

  const sender = parseAddress(event.data.from).email;
  if (!sender) return false;
  if (await emailAlreadyStored(account.id, emailId)) return false;
  if (!(await withinEmailLimits(account.id, sender))) return false;

  const email = await fetchReceivedEmail(emailId);
  const rawText = email.text?.trim() ? email.text : email.html ? htmlToText(email.html) : '';
  const attachments =
    (event.data.attachments?.length ?? 0) > 0
      ? (await listReceivedAttachments(emailId).catch(() => []))
          .slice(0, EMAIL_MAX_ATTACHMENTS)
          .map((item) => ({ type: attachmentKind(item.content_type), url: item.download_url }))
      : [];
  const stored = await storeReceivedEmail(account, {
    externalId: emailId,
    token,
    sender,
    // The address Resend received it from is the sender; the From header only lends a name.
    fromName: parseAddress(email.headers.from || email.from).name,
    to: email.to,
    cc: email.cc,
    subject: email.subject ?? null,
    text: rawText,
    messageId: (email.message_id ?? event.data.message_id ?? '').trim() || null,
    references: [
      ...messageIds(email.headers.references),
      ...messageIds(email.headers['in-reply-to']),
    ],
    inReplyTo: messageIds(email.headers['in-reply-to'])[0] ?? null,
    verified: email.authentication?.dkim === 'pass' || email.authentication?.dmarc === 'pass',
    automated: isAutomated(email.headers, sender),
    sentAt: new Date(email.created_at ?? event.data.created_at ?? Date.now()),
    attachments,
  });
  if (stored?.hasMedia) {
    await afterResponse(() => persistMessageMedia(adminDb(), [stored.id], null));
  }
  return Boolean(stored);
}

export type EmailAccount = { id: string; tenantId: string };

export async function emailAlreadyStored(accountId: string, externalId: string): Promise<boolean> {
  const [already] = await adminDb()
    .select({ id: socialMessages.id })
    .from(socialMessages)
    .where(and(eq(socialMessages.accountId, accountId), eq(socialMessages.externalId, externalId)))
    .limit(1);
  return Boolean(already);
}

/** One sender's hourly share of an inbox, and the inbox's own hourly ceiling. */
export async function withinEmailLimits(accountId: string, sender: string): Promise<boolean> {
  return (
    (await consumeRateLimit({
      bucket: `email:${accountId}`,
      subject: sender,
      limit: EMAIL_SENDER_HOURLY,
      windowSeconds: 3600,
    })) &&
    (await consumeRateLimit({
      bucket: `email-inbox:${accountId}`,
      subject: accountId,
      limit: EMAIL_INBOX_HOURLY,
      windowSeconds: 3600,
    }))
  );
}

export type ReceivedEmail = {
  /** Resend's email id, or `imap:<uidvalidity>:<uid>` for a business's own mailbox. */
  externalId: string;
  token: string | null;
  sender: string;
  fromName: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  /** The text as received; quoted earlier messages are taken off here. */
  text: string;
  messageId: string | null;
  references: string[];
  inReplyTo: string | null;
  /** DKIM or DMARC passed: only then may the sender be linked to a contact (ADR-070). */
  verified: boolean;
  automated: boolean;
  sentAt: Date;
  attachments: StoredAttachment[];
  /** Earlier mail brought in when a mailbox is first read: nobody is told it has just arrived. */
  earlier?: boolean;
};

/**
 * Stores one received email in its thread, or a new one, the same way whichever way it arrived
 * (Resend, or a business's own mailbox, ADR-117). A thread is joined only by its reply token or
 * Message-ID and only when the email comes from that thread's customer.
 */
export async function storeReceivedEmail(
  account: EmailAccount,
  email: ReceivedEmail,
): Promise<{ id: string; hasMedia: boolean; conversationId: string } | null> {
  const own = stripQuotedReply(email.text);
  const body =
    own.length > EMAIL_MAX_CHARS ? `${own.slice(0, EMAIL_MAX_CHARS)}\n\n[The rest was cut.]` : own;
  const subject = (email.subject ?? '').trim().slice(0, 300) || null;
  const sentAt = Number.isNaN(email.sentAt.getTime()) ? new Date() : email.sentAt;
  const messageId = email.messageId?.trim() ?? null;

  const scope = { tenantId: account.tenantId, accountId: account.id };
  return adminDb().transaction(async (tx) => {
    let conversationId = await emailThreadFor(tx, account, {
      token: email.token,
      references: email.references,
      sender: email.sender,
    });
    if (!conversationId) {
      const [created] = await tx
        .insert(socialConversations)
        .values({
          ...scope,
          participantId: `email:${randomUUID()}`,
          participantName: email.fromName,
          participantEmail: email.sender,
          subject,
          replyToken: newReplyToken(),
        })
        .returning({ id: socialConversations.id });
      conversationId = created!.id;
    }
    const message = await recordMessage(
      tx,
      { ...scope, conversationId },
      {
        externalId: email.externalId,
        direction: 'inbound',
        body: body || (email.attachments.length > 0 ? null : '(No text)'),
        attachments: email.attachments,
        sentAt,
        emailMessageId: messageId && /^<[^<>\s]{3,250}>$/.test(messageId) ? messageId : null,
        emailMeta: {
          from: email.sender,
          fromName: email.fromName,
          to: email.to.slice(0, 20),
          cc: email.cc.slice(0, 20),
          subject,
          verified: email.verified,
          automated: email.automated,
          inReplyTo: email.inReplyTo,
        },
      },
      { countUnread: true },
    );
    if (message) {
      await afterInboundMessage(
        tx,
        { ...scope, conversationId },
        { trusted: email.verified, automated: email.automated },
        { tellTeam: !email.earlier },
      );
    }
    return message ? { ...message, conversationId } : null;
  });
}

/**
 * Resend's events about replies sent from an inbox: the Message-ID it gave the email (for
 * threading the customer's answer), delivery, and bounces or complaints as failures in words
 * the business can act on. Never backwards: a late "delivered" does not undo a failure.
 */
export async function applyResendDelivery(event: ResendEvent): Promise<void> {
  const emailId = event.data.email_id;
  if (!emailId) return;
  const target = and(
    eq(socialMessages.externalId, emailId),
    eq(socialMessages.direction, 'outbound'),
    inArray(
      socialMessages.accountId,
      adminDb()
        .select({ id: socialAccounts.id })
        .from(socialAccounts)
        .where(eq(socialAccounts.platform, 'email')),
    ),
  );
  const messageId = event.data.message_id?.trim();
  if (messageId && /^<[^<>\s]{3,250}>$/.test(messageId)) {
    await adminDb()
      .update(socialMessages)
      .set({ emailMessageId: messageId })
      .where(and(target, isNull(socialMessages.emailMessageId)));
  }
  if (event.type === 'email.delivered') {
    await adminDb()
      .update(socialMessages)
      .set({ status: 'delivered', deliveredAt: new Date(event.created_at ?? Date.now()) })
      .where(and(target, eq(socialMessages.status, 'sent')));
  } else if (
    event.type === 'email.bounced' ||
    event.type === 'email.complained' ||
    event.type === 'email.failed' ||
    event.type === 'email.suppressed'
  ) {
    const reason =
      event.type === 'email.bounced'
        ? 'The customer’s mail server refused it (bounced). Check the address.'
        : event.type === 'email.complained'
          ? 'The customer marked it as spam.'
          : event.type === 'email.suppressed'
            ? 'Not sent: this address bounced or complained before.'
            : 'The email could not be sent.';
    await adminDb()
      .update(socialMessages)
      .set({ status: 'failed', error: reason })
      .where(and(target, inArray(socialMessages.status, ['sending', 'sent', 'delivered'])));
  }
}
