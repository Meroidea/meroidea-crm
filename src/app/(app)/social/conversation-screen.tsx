import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';

import { withParams } from '@/components/data/url';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { MeroAIThreadPanel } from '@/modules/ai/components/meroai-email';
import { purgeDate } from '@/modules/social/bin-service';
import { ConversationDetails } from '@/modules/social/components/conversation-details';
import { ThreadBinControls } from '@/modules/social/components/email-bin-controls';
import { DetailsSheet } from '@/modules/social/components/details-sheet';
import { EmailList } from '@/modules/social/components/email-list';
import { EmailSenderControls } from '@/modules/social/components/email-sender-controls';
import { InboxList } from '@/modules/social/components/inbox-list';
import { getSignature } from '@/modules/social/compose-service';
import { EmailReplyBox } from '@/modules/social/components/email-reply-box';
import { InboxRealtime } from '@/modules/social/components/inbox-realtime';
import { parseAddress } from '@/modules/social/email-parse';
import { inboxDomain } from '@/modules/social/providers/resend';
import {
  CHANNEL_BORDER,
  CustomerAvatar,
  PlatformBadge,
} from '@/modules/social/components/platform-badge';
import { ReplyWindowBadge } from '@/modules/social/components/reply-window';
import { MarkRead } from '@/modules/social/components/social-tools';
import { TemplateReply } from '@/modules/social/components/template-reply';
import { ThreadView } from '@/modules/social/components/thread-view';
import { ACCOUNT_STATUS_LABELS, customerLabel, PLATFORM_LABELS } from '@/modules/social/format';
import { ConversationTicket } from '@/modules/helpdesk/components/conversation-ticket';
import { ticketsForConversation } from '@/modules/helpdesk/queries';
import { renderCannedReply } from '@/modules/social/canned';
import {
  referralLabel,
  TIKTOK_REPLY_LIMIT,
  tiktokRepliesLeft,
} from '@/modules/social/channel-conventions';
import {
  assignableMembers,
  emailInboxCanSend,
  getConversation,
  listCannedResponses,
  listConversations,
  sendableTemplates,
  senderMarkedNotCustomer,
} from '@/modules/social/queries';
import { mailboxOf, type Mailbox } from '@/modules/social/providers/types';
import { inboxFiltersSchema } from '@/modules/social/schemas';
import {
  CAPTIONS,
  MEDIA_RULES,
  REPLY_RULES,
  replyWindow,
  snoozeChoices,
  windowEnds,
} from '@/modules/social/service';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

import { EmailWorkspace } from './email-workspace';
import { areaSettings, areaSwitchedOn, loadInboxArea } from './inbox-area';

export const conversationMetadata: Metadata = { title: 'Conversation' };

/**
 * One conversation beside its area's list (ADR-073): the Social inbox at /social/{id}, Email at
 * /email/{id}. A link to the other area's address (an old bookmark, a ticket's link) is sent on to
 * the right one with its filters.
 */
export async function ConversationScreen({
  id,
  query,
  mailbox,
}: {
  id: string;
  query: Record<string, string | string[] | undefined>;
  mailbox: Mailbox;
}) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'social.view');
  const parsed = z.uuid().safeParse(id);
  const filters = inboxFiltersSchema.parse(query);
  if (!areaSwitchedOn(ctx.tenant.features, mailbox)) notFound();
  const thread = parsed.success ? await getConversation(ctx, parsed.data) : null;
  if (!thread) notFound();
  const { conversation, platform } = thread;
  const basePath = mailbox === 'email' ? '/email' : '/social';
  const current =
    mailbox === 'email'
      ? { view: filters.view, folder: filters.folder, q: filters.q }
      : { view: filters.view, platform: filters.platform, q: filters.q };
  if (mailboxOf(platform) !== mailbox) {
    const target = mailboxOf(platform) === 'email' ? '/email' : '/social';
    redirect(withParams(`${target}/${conversation.id}`, { view: filters.view, q: filters.q }, {}));
  }
  const [list, area, notCustomer] = await Promise.all([
    listConversations(ctx, filters, mailbox),
    loadInboxArea(ctx, mailbox),
    mailbox === 'email'
      ? senderMarkedNotCustomer(ctx, conversation.participantEmail)
      : Promise.resolve(false),
  ]);

  const name = customerLabel({ ...conversation, platform });
  const canReply = hasPermission(ctx, 'social.reply');
  const window = replyWindow(platform, conversation.lastInboundAt);
  const accountLive = !thread.accountDisconnectedAt && thread.accountStatus === 'active';
  // A thread in the Bin is read-only until restored (ADR-093).
  const inBin = mailbox === 'email' && conversation.deletedAt !== null;
  const blockedReason = inBin
    ? 'This email is in the Bin. Restore it to reply.'
    : !accountLive
      ? thread.accountDisconnectedAt
        ? 'This account is disconnected. Connect it again to reply.'
        : 'This account needs to be connected again before you can reply.'
      : window.ok
        ? null
        : window.reason;
  // WhatsApp: an approved template may be sent at any time, the only option after 24 hours.
  const templates =
    platform === 'whatsapp' && canReply && accountLive
      ? await sendableTemplates(ctx, thread.accountId)
      : [];
  const templateOnly = platform === 'whatsapp' && accountLive && !window.ok;
  const contactLabel = ctx.tenant.labels.contact.singular;
  const back = withParams(basePath, current, {});
  const canTicket = hasPermission(ctx, 'tickets.work');
  const [members, cannedRows, conversationTickets] = await Promise.all([
    assignableMembers(ctx),
    canReply ? listCannedResponses(ctx) : Promise.resolve([]),
    canTicket ? ticketsForConversation(ctx, conversation.id) : Promise.resolve([]),
  ]);
  const customerName = thread.contactName ?? conversation.participantName;
  const cannedValues = {
    contactName: customerName,
    contactFirstName: customerName?.trim().split(/\s+/)[0] ?? null,
    agentName: members.find((member) => member.userId === ctx.userId)?.fullName ?? null,
  };
  const canned = cannedRows.map((reply) => ({
    ...reply,
    body: renderCannedReply(reply.body, cannedValues),
  }));
  const ends = windowEnds(platform, conversation.lastInboundAt);
  const repliesLeft = tiktokRepliesLeft(platform, conversation.lastInboundAt, thread.messages);
  const snoozeOptions = snoozeChoices(ctx.tenant.timezone);
  const snoozed = thread.snoozedNow;
  const accountBadge = accountLive
    ? null
    : (ACCOUNT_STATUS_LABELS[
        thread.accountDisconnectedAt ? 'disconnected' : thread.accountStatus
      ] ?? null);
  const details = (
    <ConversationDetails
      conversationId={conversation.id}
      name={name}
      hasPicture={conversation.participantAvatarPath !== null}
      platform={platform}
      handle={conversation.participantUsername}
      phone={conversation.participantPhone}
      email={conversation.participantEmail}
      accountName={thread.accountName}
      accountBadge={accountBadge}
      window={
        // Email and live chat have no reply window (ADR-070, ADR-072).
        platform === 'email' || platform === 'livechat'
          ? null
          : {
              normal: ends.normal?.toISOString() ?? null,
              human: ends.human?.toISOString() ?? null,
            }
      }
      status={
        snoozed ? 'snoozed' : conversation.status === 'snoozed' ? 'open' : conversation.status
      }
      snoozedLabel={
        snoozed ? `Snoozed until ${formatDateTime(ctx, conversation.snoozedUntil)}` : null
      }
      snoozeOptions={snoozeOptions}
      cameFrom={referralLabel(conversation.referral)}
      assignedUserId={conversation.assignedUserId}
      members={canReply ? members : []}
      myUserId={ctx.userId}
      canReply={canReply}
      contact={{
        label: contactLabel,
        id: conversation.contactId,
        name: thread.contactName,
        email: thread.contactEmail,
        phone: thread.contactPhone,
        canLink: canReply && hasPermission(ctx, 'contacts.view'),
        match: conversation.contactMatch,
        suggestions: thread.suggestions,
      }}
      ticket={
        canTicket ? (
          <ConversationTicket
            conversationId={conversation.id}
            tickets={conversationTickets}
            defaultSubject={`${PLATFORM_LABELS[platform]} conversation with ${name}`.slice(0, 160)}
          />
        ) : null
      }
    />
  );

  // Reply all (ADR-091): everyone an email went to, less the thread's person and our inboxes.
  const domain = inboxDomain();
  const replyAllCc = (message: (typeof thread.messages)[number]): string[] => {
    if (mailbox !== 'email' || message.direction === 'note') return [];
    const listed =
      message.direction === 'inbound'
        ? [...(message.emailMeta?.to ?? []), ...(message.emailMeta?.cc ?? [])]
        : [...(message.composed?.to ?? []), ...(message.composed?.cc ?? [])];
    const addresses = listed
      .map((raw) => parseAddress(raw).email)
      .filter((email): email is string => Boolean(email))
      .filter(
        (email) =>
          email !== conversation.participantEmail && !(domain && email.endsWith(`@${domain}`)),
      );
    return [...new Set(addresses)];
  };
  // A business's own mailbox can always send; another inbox needs the platform's email (ADR-117).
  const emailSends =
    mailbox === 'email' && canReply ? await emailInboxCanSend(ctx, thread.accountId) : false;
  const signature = emailSends ? await getSignature(ctx) : null;

  const threadItems = thread.messages.map((message) => ({
    id: message.id,
    direction: message.direction,
    body: message.body,
    attachments: message.attachments,
    sentAtLabel: formatDateTime(ctx, message.sentAt),
    status: message.status,
    error: message.error,
    sentByName: message.sentByName,
    reactions: message.reactions,
    unsent: message.unsentAt !== null,
    unverified: message.direction === 'inbound' && message.emailMeta?.verified === false,
    automated: message.emailMeta?.automated === true,
    composed: message.composed,
    replyAllCc: replyAllCc(message),
  }));

  if (mailbox === 'email' && area.area.kind === 'email') {
    return (
      <EmailWorkspace
        filters={filters}
        unread={area.area.unread}
        mailboxLabel={area.mailboxLabel}
        settings={areaSettings(ctx, mailbox, area.area)}
        reading
        actions={<InboxRealtime tenantId={ctx.tenantId} />}
        canCompose={area.newEmailFrom.length > 0}
        drafts={area.drafts}
        meroAI={area.meroAI}
        list={
          <EmailList
            rows={list.rows}
            filters={filters}
            nextCursor={list.nextCursor}
            activeId={conversation.id}
            hasAccounts={area.hasAccounts}
            canManage={hasPermission(ctx, 'social.manage')}
            canReply={hasPermission(ctx, 'social.reply')}
            timeZone={ctx.tenant.timezone}
          />
        }
      >
        <MarkRead conversationId={conversation.id} unread={conversation.unreadCount} />
        <section
          aria-label={`Email with ${name}`}
          className="flex min-h-[70dvh] min-w-0 flex-1 flex-col gap-3 rounded-xl border bg-muted/30 p-3 sm:p-4 lg:min-h-0 lg:overflow-hidden"
        >
          <Link
            href={back}
            className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground lg:hidden"
          >
            <ArrowLeft aria-hidden className="size-4" /> Email
          </Link>
          <header className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1 basis-60">
              <h2
                className="text-lg font-semibold tracking-tight wrap-anywhere sm:text-xl"
                data-sensitive
              >
                {conversation.subject ?? '(no subject)'}
              </h2>
              <p className="text-xs text-muted-foreground">
                {thread.messages.length} {thread.messages.length === 1 ? 'message' : 'messages'}
                {conversation.contactId && thread.contactName ? (
                  <>
                    {', '}
                    {contactLabel}:{' '}
                    <Link
                      href={`/contacts/${conversation.contactId}`}
                      className="underline-offset-4 hover:underline"
                      data-sensitive
                    >
                      {thread.contactName}
                    </Link>
                  </>
                ) : null}
                {snoozed ? `, snoozed until ${formatDateTime(ctx, conversation.snoozedUntil)}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canReply && (
                <ThreadBinControls
                  conversationId={conversation.id}
                  important={conversation.important}
                  inBin={inBin}
                  canManage={hasPermission(ctx, 'social.manage')}
                  backHref={back}
                />
              )}
              {canReply && !inBin && !conversation.contactId && (
                <EmailSenderControls
                  conversationId={conversation.id}
                  markedNotCustomer={notCustomer}
                />
              )}
              <DetailsSheet title={name} alwaysShown>
                {details}
              </DetailsSheet>
            </div>
          </header>

          {inBin && conversation.deletedAt && (
            <p
              role="status"
              className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text"
            >
              In the Bin since {formatDateTime(ctx, conversation.deletedAt)}. It will be deleted
              forever on {formatDateTime(ctx, purgeDate(conversation.deletedAt))} unless it is
              restored, or the customer writes again.
            </p>
          )}

          {area.meroAI && !inBin && (
            <MeroAIThreadPanel
              conversationId={conversation.id}
              contactId={conversation.contactId}
              canNote={canReply}
              canTask={hasPermission(ctx, 'tasks.manage')}
              canReply={canReply && emailSends}
              currentUserId={ctx.userId}
            />
          )}

          <ThreadView
            conversationId={conversation.id}
            platform={platform}
            platformLabel={PLATFORM_LABELS[platform]}
            canReply={canReply}
            canned={canned}
            articles={ctx.tenant.features.includes('knowledge_base')}
            presence={{ tenantId: ctx.tenantId, userId: ctx.userId, members }}
            blockedReason={blockedReason}
            humanAgent={false}
            maxChars={REPLY_RULES[platform].maxChars}
            attach={
              accountLive && Object.keys(MEDIA_RULES[platform]).length > 0
                ? {
                    limits: MEDIA_RULES[platform],
                    captions: CAPTIONS[platform],
                    platformLabel: PLATFORM_LABELS[platform],
                  }
                : null
            }
            email={{
              customerName: name,
              customerEmail: conversation.participantEmail,
              accountName: thread.accountName,
              accountAddress: thread.accountUsername,
            }}
            emailReply={
              canReply && !inBin && emailSends ? (
                <EmailReplyBox
                  conversationId={conversation.id}
                  accountId={thread.accountId}
                  signature={signature?.useOnReplies ? signature.doc : null}
                  canned={canned}
                  articles={ctx.tenant.features.includes('knowledge_base')}
                  meroAI={area.meroAI}
                />
              ) : null
            }
            messages={threadItems}
          />
          <p className="text-xs text-muted-foreground">
            Replies are emailed from {thread.accountName} with the subject “Re:{' '}
            {conversation.subject ?? 'your message'}”, and the customer’s answers come back here.
          </p>
        </section>
      </EmailWorkspace>
    );
  }

  return (
    <div className="flex w-full max-w-screen-2xl flex-col gap-4">
      <MarkRead conversationId={conversation.id} unread={conversation.unreadCount} notices />
      <div className="flex items-center justify-between gap-3">
        <Link
          href={back}
          className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" />{' '}
          {mailbox === 'email' ? 'Email' : 'Social inbox'}
        </Link>
        <div className="flex items-center gap-2">
          <InboxRealtime tenantId={ctx.tenantId} />
          <DetailsSheet title={name}>{details}</DetailsSheet>
        </div>
      </div>

      <div className="grid gap-4 lg:h-[calc(100dvh-10rem)] lg:min-h-[32rem] lg:grid-cols-[20rem_1fr] 2xl:grid-cols-[20rem_1fr_20rem]">
        <div className="hidden min-h-0 lg:flex">
          <InboxList
            area={area.area}
            rows={list.rows}
            filters={filters}
            nextCursor={list.nextCursor}
            activeId={conversation.id}
            hasAccounts={area.hasAccounts}
            canManage={hasPermission(ctx, 'social.manage')}
          />
        </div>

        <section
          aria-label={`Conversation with ${name}`}
          className={cn(
            'flex min-h-[70dvh] min-w-0 flex-col gap-3 rounded-xl border border-t-4 bg-card p-3 sm:p-4 lg:min-h-0 lg:overflow-y-auto',
            CHANNEL_BORDER[platform],
          )}
        >
          <header className="flex flex-wrap items-center gap-3 border-b pb-3">
            <CustomerAvatar
              conversationId={conversation.id}
              name={name}
              hasPicture={conversation.participantAvatarPath !== null}
              className="size-10 text-sm"
            />
            <div className="min-w-0 flex-1 basis-48">
              <h1 className="truncate text-lg font-semibold tracking-tight" data-sensitive>
                {name}
              </h1>
              {conversation.subject && (
                <p className="truncate text-sm font-medium" data-sensitive>
                  {conversation.subject}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <PlatformBadge platform={platform} />
                <span>to {thread.accountName}</span>
                {conversation.lastInboundAt && (
                  <span>Last wrote {formatDateTime(ctx, conversation.lastInboundAt)}</span>
                )}
              </div>
            </div>
            {platform === 'email' && canReply && !conversation.contactId && (
              <EmailSenderControls
                conversationId={conversation.id}
                markedNotCustomer={notCustomer}
              />
            )}
            {repliesLeft !== null && (
              <span
                className="rounded-md border px-2 py-0.5 text-xs tabular-nums"
                title="TikTok allows ten replies in the 48 hours after the customer’s last message."
              >
                {repliesLeft} of {TIKTOK_REPLY_LIMIT} replies left
              </span>
            )}
            {platform === 'livechat' && (
              <span className="rounded-md border px-2 py-0.5 text-xs">Visitor on your website</span>
            )}
            {platform !== 'email' && platform !== 'livechat' && (
              <ReplyWindowBadge
                normalEndsAt={ends.normal?.toISOString() ?? null}
                humanEndsAt={ends.human?.toISOString() ?? null}
              />
            )}
          </header>

          {area.meroAI && (
            <MeroAIThreadPanel
              conversationId={conversation.id}
              contactId={conversation.contactId}
              canNote={canReply}
              canTask={hasPermission(ctx, 'tasks.manage')}
              canReply={false}
              currentUserId={ctx.userId}
              channel="chat"
            />
          )}

          <ThreadView
            conversationId={conversation.id}
            platform={platform}
            platformLabel={PLATFORM_LABELS[platform]}
            canReply={canReply}
            canned={canned}
            articles={ctx.tenant.features.includes('knowledge_base')}
            presence={{ tenantId: ctx.tenantId, userId: ctx.userId, members }}
            blockedReason={templateOnly ? null : blockedReason}
            textReply={!templateOnly}
            humanAgent={window.ok && window.humanAgent}
            maxChars={REPLY_RULES[platform].maxChars}
            attach={
              // Live chat takes text only.
              accountLive && Object.keys(MEDIA_RULES[platform]).length > 0
                ? {
                    limits: MEDIA_RULES[platform],
                    captions: CAPTIONS[platform],
                    platformLabel: PLATFORM_LABELS[platform],
                  }
                : null
            }
            extra={
              platform === 'whatsapp' && accountLive ? (
                window.ok ? (
                  <details className="rounded-xl border bg-card p-3 text-sm">
                    <summary className="cursor-pointer font-medium">
                      Send a template instead
                    </summary>
                    <div className="mt-3">
                      <TemplateReply
                        conversationId={conversation.id}
                        templates={templates}
                        canManage={hasPermission(ctx, 'social.manage')}
                      />
                    </div>
                  </details>
                ) : (
                  <div className="rounded-xl border bg-card p-3">
                    <TemplateReply
                      conversationId={conversation.id}
                      templates={templates}
                      canManage={hasPermission(ctx, 'social.manage')}
                      notice={window.ok ? undefined : window.reason}
                    />
                  </div>
                )
              ) : null
            }
            messages={threadItems}
          />
          <p className={templateOnly ? 'hidden' : 'text-xs text-muted-foreground'}>
            {platform === 'email'
              ? `Replies are emailed from ${thread.accountName} with the subject “Re: ${conversation.subject ?? 'your message'}”, and the customer’s answers come back here.`
              : platform === 'livechat'
                ? 'Replies appear in the visitor’s chat on your website within a few seconds, while their chat is open or the next time they open it there.'
                : platform === 'tiktok'
                  ? 'TikTok allows up to 10 replies within 48 hours of the customer’s last message.'
                  : platform === 'whatsapp'
                    ? 'Free-form replies within 24 hours of the customer’s last message; after that, an approved template. Meta charges for templates and for replies beyond 1,000 a month.'
                    : 'Replies are allowed within 24 hours of the customer’s last message, or 7 days as a reply from a person.'}
          </p>
        </section>

        <aside
          aria-label="Conversation details"
          className="hidden min-h-0 overflow-y-auto rounded-xl border bg-card p-4 2xl:block"
        >
          {details}
        </aside>
      </div>
    </div>
  );
}
