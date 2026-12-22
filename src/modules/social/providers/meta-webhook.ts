import { createHmac, timingSafeEqual } from 'node:crypto';

import { emojiOf } from './types';
import type {
  ProviderAttachment,
  ProviderMessage,
  ProviderReaction,
  ProviderReferral,
  SocialPlatform,
} from './types';

/**
 * Meta signs every webhook with `X-Hub-Signature-256: sha256=<hex>`, an HMAC-SHA256 of the raw
 * request body keyed with the app secret. The raw bytes must be hashed as received: Meta signs
 * its escaped-unicode JSON, so re-serialising the parsed body gives a different hash.
 */
export function verifyMetaSignature(
  rawBody: Uint8Array,
  header: string | null,
  appSecret: string,
): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** One message event from a Meta webhook, normalised. */
export type MetaMessageEvent = {
  platform: Extract<SocialPlatform, 'facebook' | 'instagram'>;
  /** The business's Page or Instagram account the event belongs to. */
  accountExternalId: string;
  /** The customer's page- or account-scoped id. */
  participantId: string;
  message: ProviderMessage;
  /** The ad or link this message came through, when Meta says so (ADR-128). */
  referral: ProviderReferral | null;
};

type Messaging = {
  sender?: { id?: unknown };
  recipient?: { id?: unknown };
  timestamp?: unknown;
  message?: {
    mid?: unknown;
    text?: unknown;
    is_echo?: unknown;
    is_deleted?: unknown;
    attachments?: unknown;
    /** Instagram: the customer answered one of the business's stories. */
    reply_to?: { story?: { id?: unknown; url?: unknown } };
    referral?: unknown;
  };
  /** A tap on a button the business offered (a menu, "Get started", a card). */
  postback?: { mid?: unknown; title?: unknown; referral?: unknown };
  reaction?: { mid?: unknown; action?: unknown; reaction?: unknown; emoji?: unknown };
  referral?: unknown;
};

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : null;

function attachmentsOf(value: unknown): ProviderAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map((item) => {
    const raw = item as { type?: unknown; payload?: { url?: unknown } };
    const type = typeof raw.type === 'string' ? raw.type.slice(0, 20) : 'other';
    const url = raw.payload?.url;
    return typeof url === 'string' && /^https:\/\//.test(url) && url.length < 2048
      ? { type, url }
      : { type };
  });
}

/**
 * The story an Instagram message answers (`reply_to.story.url`), as an attachment saved when the
 * message arrives (ADR-073): Meta documents it as a CDN link and does not say how long it lasts, so
 * it is not left to fetch later. A mention of the business in a story arrives as a
 * `story_mention` attachment already.
 */
function storyReplyOf(message: Messaging['message']): ProviderAttachment[] {
  const url = message?.reply_to?.story?.url;
  return typeof url === 'string' && /^https:\/\//.test(url) && url.length < 2048
    ? [{ type: 'story_reply', url }]
    : [];
}

/**
 * The message events in a verified Meta webhook body, for Pages (`object: page`) and Instagram
 * accounts (`object: instagram`). An echo is the business's own message, sent from Meroidea or
 * from the Facebook or Instagram app. A tapped button is kept as a message with the button's
 * words. Receipts, reactions and unsent messages are read by the parsers below.
 */
export function parseMetaWebhook(body: unknown): MetaMessageEvent[] {
  const root = body as { object?: unknown; entry?: unknown };
  const platform =
    root?.object === 'page' ? 'facebook' : root?.object === 'instagram' ? 'instagram' : null;
  if (!platform || !Array.isArray(root.entry)) return [];
  const events: MetaMessageEvent[] = [];
  for (const entry of root.entry.slice(0, 100)) {
    const accountExternalId = str((entry as { id?: unknown }).id);
    const messaging = (entry as { messaging?: unknown }).messaging;
    if (!accountExternalId || !Array.isArray(messaging)) continue;
    for (const item of messaging.slice(0, 100) as Messaging[]) {
      const at = timeOf(item.timestamp);
      const tapped = str(item.postback?.title);
      const tapId = str(item.postback?.mid);
      const tapper = str(item.sender?.id);
      if (tapped && tapId && tapper && tapper !== accountExternalId) {
        events.push({
          platform,
          accountExternalId,
          participantId: tapper,
          message: {
            externalId: tapId,
            direction: 'inbound',
            body: tapped,
            attachments: [],
            sentAt: at,
          },
          referral: referralOf(item.postback?.referral, at),
        });
        continue;
      }
      const message = item.message;
      const mid = str(message?.mid);
      if (!message || !mid || message.is_deleted === true) continue;
      const echo = message.is_echo === true;
      const senderId = str(item.sender?.id);
      const recipientId = str(item.recipient?.id);
      const participantId = echo ? recipientId : senderId;
      if (!participantId) continue;
      events.push({
        platform,
        accountExternalId,
        participantId,
        message: {
          externalId: mid,
          direction: echo ? 'outbound' : 'inbound',
          body: typeof message.text === 'string' ? message.text.slice(0, 20_000) : null,
          attachments: [...storyReplyOf(message), ...attachmentsOf(message.attachments)].slice(
            0,
            10,
          ),
          sentAt: at,
        },
        referral: echo ? null : referralOf(message.referral, at),
      });
    }
  }
  return events;
}

/** Meta sends milliseconds, as a number or (on postbacks) as text. */
function timeOf(value: unknown): Date {
  const ms = typeof value === 'string' ? Number(value) : value;
  const date = typeof ms === 'number' && ms > 0 ? new Date(ms) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/** Where the customer came from: a Click to Messenger or Instagram ad, a shop product, a link. */
function referralOf(value: unknown, at: Date): ProviderReferral | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as {
    ref?: unknown;
    source?: unknown;
    ad_id?: unknown;
    ads_context_data?: { ad_title?: unknown } | null;
    product?: { id?: unknown } | null;
  };
  const productId = str(raw.product?.id);
  const adId = str(raw.ad_id);
  const ref = str(raw.ref);
  const kind = productId ? 'product' : raw.source === 'ADS' || adId ? 'ad' : 'link';
  return {
    kind,
    id: productId ?? adId,
    title: str(raw.ads_context_data?.ad_title)?.slice(0, 200) ?? null,
    url: null,
    ref: ref?.slice(0, 200) ?? null,
    at,
  };
}

/** Meta names a reaction as well as (usually) sending its emoji. */
const REACTION_EMOJI: Record<string, string> = {
  like: '👍',
  dislike: '👎',
  love: '❤️',
  smile: '😆',
  laugh: '😆',
  wow: '😮',
  sad: '😢',
  angry: '😠',
};

/** What changes a conversation without being a message in it (ADR-128). */
export type MetaChangeEvent = {
  platform: Extract<SocialPlatform, 'facebook' | 'instagram'>;
  accountExternalId: string;
} & (
  | { kind: 'reaction'; reaction: ProviderReaction }
  /** The sender took the message back. */
  | { kind: 'unsent'; messageId: string; at: Date }
  /** A known customer came back through an ad or link, without writing yet. */
  | { kind: 'referral'; participantId: string; referral: ProviderReferral }
);

/**
 * Reactions, unsent messages and referrals in a verified Meta webhook. Meta documents
 * `is_deleted` for Instagram only; it is honoured on Messenger too if it ever comes.
 */
export function parseMetaChanges(body: unknown): MetaChangeEvent[] {
  const root = body as { object?: unknown; entry?: unknown };
  const platform =
    root?.object === 'page' ? 'facebook' : root?.object === 'instagram' ? 'instagram' : null;
  if (!platform || !Array.isArray(root.entry)) return [];
  const changes: MetaChangeEvent[] = [];
  for (const entry of root.entry.slice(0, 100)) {
    const accountExternalId = str((entry as { id?: unknown }).id);
    const messaging = (entry as { messaging?: unknown }).messaging;
    if (!accountExternalId || !Array.isArray(messaging)) continue;
    const base = { platform, accountExternalId } as const;
    for (const item of messaging.slice(0, 100) as Messaging[]) {
      const at = timeOf(item.timestamp);
      const senderId = str(item.sender?.id);
      const deleted = item.message?.is_deleted === true ? str(item.message.mid) : null;
      if (deleted) {
        changes.push({ ...base, kind: 'unsent', messageId: deleted, at });
        continue;
      }
      const target = str(item.reaction?.mid);
      if (item.reaction && target && senderId) {
        const name = str(item.reaction.reaction);
        const emoji = emojiOf(item.reaction.emoji) ?? REACTION_EMOJI[name ?? ''] ?? null;
        const removed = item.reaction.action === 'unreact';
        // A reaction Meta neither names nor draws has nothing to show.
        if (!removed && !emoji) continue;
        changes.push({
          ...base,
          kind: 'reaction',
          reaction: {
            messageId: target,
            by: senderId === accountExternalId ? 'business' : 'customer',
            emoji: removed ? null : emoji,
            at,
          },
        });
        continue;
      }
      if (item.message || item.postback || !senderId) continue;
      const referral = referralOf(item.referral, at);
      if (referral) {
        changes.push({ ...base, kind: 'referral', participantId: senderId, referral });
      }
    }
  }
  return changes;
}

/** A delivery or read receipt for the business's own messages, from a verified webhook. */
export type MetaReceiptEvent = {
  platform: Extract<SocialPlatform, 'facebook' | 'instagram'>;
  accountExternalId: string;
  participantId: string;
  kind: 'delivered' | 'read';
  /** Messenger: every message sent at or before this time. */
  watermark: Date | null;
  /** Messenger deliveries list ids; Instagram's "seen" names the one message read. */
  mids: string[];
};

/**
 * Receipts in a verified Meta webhook: Messenger `delivery` (mids and/or watermark) and `read`
 * (watermark), Instagram `read` (`messaging_seen`, one mid). The customer is the sender.
 */
export function parseMetaReceipts(body: unknown): MetaReceiptEvent[] {
  const root = body as { object?: unknown; entry?: unknown };
  const platform =
    root?.object === 'page' ? 'facebook' : root?.object === 'instagram' ? 'instagram' : null;
  if (!platform || !Array.isArray(root.entry)) return [];
  const receipts: MetaReceiptEvent[] = [];
  for (const entry of root.entry.slice(0, 100)) {
    const accountExternalId = str((entry as { id?: unknown }).id);
    const messaging = (entry as { messaging?: unknown }).messaging;
    if (!accountExternalId || !Array.isArray(messaging)) continue;
    for (const item of messaging.slice(0, 100) as {
      sender?: { id?: unknown };
      delivery?: { mids?: unknown; watermark?: unknown };
      read?: { watermark?: unknown; mid?: unknown };
    }[]) {
      const participantId = str(item.sender?.id);
      if (!participantId) continue;
      const event = item.delivery ?? item.read;
      if (!event) continue;
      const watermark = typeof event.watermark === 'number' ? new Date(event.watermark) : null;
      const mids = [
        ...(Array.isArray(item.delivery?.mids) ? item.delivery.mids : []),
        item.read?.mid,
      ]
        .map(str)
        .filter((mid): mid is string => mid !== null)
        .slice(0, 100);
      if (!watermark && mids.length === 0) continue;
      receipts.push({
        platform,
        accountExternalId,
        participantId,
        kind: item.delivery ? 'delivered' : 'read',
        watermark,
        mids,
      });
    }
  }
  return receipts;
}
