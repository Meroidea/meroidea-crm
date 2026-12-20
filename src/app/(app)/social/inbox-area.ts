import 'server-only';

import type { InboxArea } from '@/modules/social/components/inbox-list';
import { meroAIEmailAvailable } from '@/modules/ai/meroai-email';
import { countDrafts } from '@/modules/social/compose-service';
import type { EmailInboxOption } from '@/modules/social/components/email-compose';
import { emailInboxConfigured } from '@/modules/social/providers/resend';
import { mailboxOf, type Mailbox } from '@/modules/social/providers/types';
import { countEmailUnread, countUnread, listAccounts } from '@/modules/social/queries';
import { hasPermission, type TenantContext } from '@/server/context';

/** What an area's list shows above its conversations, and whether it has any account yet. */
export async function loadInboxArea(
  ctx: TenantContext,
  mailbox: Mailbox,
): Promise<{
  area: InboxArea;
  hasAccounts: boolean;
  mailboxLabel: string | null;
  /** The inbox addresses this person may write a new email from (ADR-089). */
  newEmailFrom: EmailInboxOption[];
  /** How many drafts they have (ADR-091); null when they cannot write emails. */
  drafts: number | null;
  /** MeroAI may be offered on this area's threads to this person (ADR-092, ADR-115). */
  meroAI: boolean;
}> {
  const { accounts } = await listAccounts(ctx);
  const own = accounts.filter((account) => mailboxOf(account.platform) === mailbox);
  if (mailbox === 'email') {
    // A business's own mailbox sends through its own server (ADR-117); any other inbox needs
    // the platform's email set up.
    const sendable = hasPermission(ctx, 'social.reply')
      ? own.filter((account) => account.mailbox || emailInboxConfigured())
      : [];
    const canWrite = sendable.length > 0;
    return {
      area: { kind: 'email', unread: await countEmailUnread(ctx) },
      hasAccounts: own.length > 0,
      mailboxLabel: own[0]?.username ?? own[0]?.name ?? null,
      newEmailFrom: sendable.map((account) => ({
        id: account.id,
        address: account.username ?? '',
        name: account.name,
      })),
      drafts: canWrite ? await countDrafts(ctx) : null,
      meroAI: meroAIEmailAvailable(ctx),
    };
  }
  return {
    area: {
      kind: 'social',
      platforms: [...new Set(own.map((account) => account.platform))],
      unread: await countUnread(ctx),
    },
    hasAccounts: own.length > 0,
    mailboxLabel: null,
    newEmailFrom: [],
    drafts: null,
    // Summaries and questions only (ADR-115); writing replies with MeroAI stays in Email.
    meroAI: meroAIEmailAvailable(ctx),
  };
}

/** Whether an area's feature is on: email for Email; social media or live chat for the inbox. */
export function areaSwitchedOn(features: readonly string[], mailbox: Mailbox): boolean {
  return mailbox === 'email'
    ? features.includes('email_channel')
    : features.includes('social') || features.includes('live_chat');
}

/** The links in an area's Settings menu, by what the person may do (ADR-073). */
export function areaSettings(
  ctx: TenantContext,
  mailbox: Mailbox,
  area: InboxArea,
): { href: string; label: string }[] {
  const canManage = hasPermission(ctx, 'social.manage');
  return [
    canManage && {
      href:
        mailbox === 'email' ? '/settings/channels?area=email' : '/settings/channels?area=social',
      label: mailbox === 'email' ? 'Email inbox address' : 'Connected accounts',
    },
    mailbox === 'social' &&
      canManage &&
      area.kind === 'social' &&
      area.platforms.includes('whatsapp') && {
        href: '/settings/whatsapp-templates',
        label: 'WhatsApp templates',
      },
    hasPermission(ctx, 'social.reply') && { href: '/social/replies', label: 'Saved replies' },
    mailbox === 'email' &&
      hasPermission(ctx, 'social.reply') && { href: '/settings/signature', label: 'My signature' },
  ].filter((item): item is { href: string; label: string } => Boolean(item));
}
