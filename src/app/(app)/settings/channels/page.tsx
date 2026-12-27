import type { Metadata } from 'next';
import Link from 'next/link';

import { Avatar } from '@/components/data/avatar';
import { PageHeader } from '@/components/data/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { formatDateTime } from '@/lib/format';
import { getLeadConfig } from '@/modules/leads/config';
import {
  AccountLeadSetting,
  ConnectButton,
  DisconnectButton,
} from '@/modules/social/components/social-tools';
import {
  ChatWidgetCreate,
  ChatWidgetSettings,
} from '@/modules/social/components/chat-widget-setup';
import { EmailInboxConnect } from '@/modules/social/components/email-inbox-connect';
import {
  MailboxConnect,
  MailboxStatus,
  type MailboxView,
} from '@/modules/social/components/mailbox-setup';
import { WhatsAppConnect } from '@/modules/social/components/whatsapp-connect';
import { inboxDomain } from '@/modules/social/providers/resend';
import {
  ACCOUNT_STATUS_LABELS,
  HISTORY_SYNC_LABELS,
  PLATFORM_LABELS,
} from '@/modules/social/format';
import { whatsappSignupSettings } from '@/modules/social/providers/whatsapp';
import { mailboxOf, type Mailbox } from '@/modules/social/providers/types';
import { listAccounts, listMailboxes } from '@/modules/social/queries';
import { SectionTabs } from '@/modules/settings/components/section-tabs';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';
import { serverEnv } from '@/server/env';

import { areaSwitchedOn } from '../../social/inbox-area';

const SECTION = settingsSection('channels');
export const metadata: Metadata = { title: SECTION.title };

const ERRORS: Record<string, string> = {
  cancelled: 'Connecting was cancelled before any account was shared.',
  expired: 'That sign-in took too long or came from another window. Please try again.',
  forbidden: 'You do not have permission to connect accounts.',
  provider: 'The platform refused the connection. Please try again, or ask the platform owner.',
  internal: 'The connection didn’t finish on our side. Wait a minute, then connect again.',
  unknown: 'That is not a platform Meroidea connects to.',
};

export default async function ConnectedAccountsPage({
  searchParams,
}: PageProps<'/settings/channels'>) {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const params = await searchParams;
  // Each area keeps its own settings (ADR-073): Email's inbox address, or the Social inbox's
  // social media accounts and website chat. Only the areas switched on for the business show.
  const areas = (['social', 'email'] as const).filter((candidate) =>
    areaSwitchedOn(ctx.tenant.features, candidate),
  );
  const area: Mailbox =
    areas.find((candidate) => candidate === params.area) ?? areas[0] ?? 'social';
  const listed = await listAccounts(ctx);
  const available = listed.available;
  const accounts = listed.accounts.filter((account) => mailboxOf(account.platform) === area);
  // A mailbox's servers and its last check (ADR-117), dates in the business's time zone.
  const mailboxes = new Map<string, MailboxView>(
    area === 'email'
      ? (await listMailboxes(ctx)).map((row) => [
          row.accountId,
          {
            ...row,
            lastChecked: row.lastCheckedAt ? formatDateTime(ctx, row.lastCheckedAt) : null,
          },
        ])
      : [],
  );
  // New leads for unknown senders need contacts (ADR-068).
  const crm = ctx.tenant.features.includes('contacts');
  // Tickets for new conversations need the helpdesk (ADR-069).
  const helpdesk = ctx.tenant.features.includes('helpdesk');
  // Each channel is its own feature (ADR-070): social media, and the email inbox.
  const socialOn = area === 'social' && ctx.tenant.features.includes('social');
  const emailOn = area === 'email' && ctx.tenant.features.includes('email_channel');
  const chatOn = area === 'social' && ctx.tenant.features.includes('live_chat');
  const appUrl = serverEnv().APP_URL.replace(/\/+$/, '');
  const domain = inboxDomain();
  const sources = crm
    ? (await getLeadConfig(ctx)).sources
        .filter((source) => source.isActive)
        .map((source) => ({ id: source.id, name: source.name }))
    : [];
  const whatsapp = available.whatsapp ? whatsappSignupSettings() : null;
  const one = (key: string) => (typeof params[key] === 'string' ? (params[key] as string) : null);
  const error = one('error');
  const connected = Number(one('connected') ?? NaN);
  const skipped = Number(one('skipped') ?? 0);
  const failed = Number(one('failed') ?? 0);

  return (
    <>
      <PageHeader title={SECTION.title} description={SECTION.description} />
      <SectionTabs
        label="Channel"
        current={area}
        tabs={areas.map((key) => ({
          key,
          label: key === 'email' ? 'Email inbox' : 'Social media and website chat',
          href: `/settings/channels?area=${key}`,
        }))}
      />

      {error && ERRORS[error] && (
        <Notice tone="error" role="alert">
          {ERRORS[error]}
        </Notice>
      )}
      {Number.isFinite(connected) && (
        <Notice
          tone={skipped > 0 || failed > 0 || connected === 0 ? 'warning' : 'success'}
          role="status"
          dismissible
        >
          {connected === 0
            ? 'No accounts were connected.'
            : `Connected ${connected} ${connected === 1 ? 'account' : 'accounts'} and imported recent conversations.`}
          {skipped > 0 &&
            ` ${skipped} ${skipped === 1 ? 'account is' : 'accounts are'} already connected to another business and ${skipped === 1 ? 'was' : 'were'} left alone.`}
          {failed > 0 && ` ${failed} could not import messages yet; see the account below for why.`}
        </Notice>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {chatOn && (
          <Card>
            <CardHeader>
              <CardTitle>Live chat</CardTitle>
              <CardDescription>
                A chat button for your website. Visitors&rsquo; messages arrive here and your
                replies appear in their chat straight away.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ChatWidgetCreate appUrl={appUrl} defaultName={ctx.tenant.name} />
            </CardContent>
          </Card>
        )}
        {emailOn && (
          <Card>
            <CardHeader>
              <CardTitle>Your own mailbox</CardTitle>
              <CardDescription>
                Connect the address you already use, such as one from Google Workspace, Microsoft
                365 or your web host. New mail is read in, and replies go out from that address
                through your own provider.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <MailboxConnect
                defaultName={ctx.tenant.name}
                contactLabel={ctx.tenant.labels.contact.singular}
                crm={crm}
              />
            </CardContent>
          </Card>
        )}
        {emailOn && (
          <Card>
            <CardHeader>
              <CardTitle>Meroidea address</CardTitle>
              <CardDescription>
                An address whose emails arrive here, threaded, with replies sent from it. Publish
                it, or forward your own support address to it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {available.email && domain ? (
                <EmailInboxConnect
                  domain={domain}
                  defaultName={ctx.tenant.name}
                  defaultLocal={ctx.tenant.slug.slice(0, 40)}
                  contactLabel={ctx.tenant.labels.contact.singular}
                  crm={crm}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Not available yet: the platform owner has not finished setting it up.
                </p>
              )}
            </CardContent>
          </Card>
        )}
        {socialOn && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Facebook and Instagram</CardTitle>
                <CardDescription>
                  Log in with Facebook or Instagram and choose your Facebook Pages and Instagram
                  professional accounts. Messenger and Instagram Direct messages then arrive here.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {available.meta ? (
                  <ConnectButton provider="meta" label="Connect Facebook or Instagram" />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Not available yet: the platform owner has not finished setting it up.
                  </p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>WhatsApp</CardTitle>
                <CardDescription>
                  Connect your business&rsquo;s WhatsApp number through Meta. Customers&rsquo;
                  WhatsApp messages then arrive here, and you can answer them.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                {whatsapp ? (
                  <WhatsAppConnect
                    appId={whatsapp.appId}
                    configId={whatsapp.configId}
                    graphVersion={whatsapp.graphVersion}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Not available yet: the platform owner has not finished setting it up.
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  Meta charges your business directly: approved templates, and replies beyond 1,000
                  a month per number. Add a payment method in Meta Business Suite (Billing &amp;
                  payments), or replies past the free 1,000 are not delivered.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>TikTok</CardTitle>
                <CardDescription>
                  Log in with your TikTok business account. It needs to be a Verified Business
                  Account set to accept messages from everyone. Not available for accounts
                  registered in the EU, Switzerland or the UK.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {available.tiktok ? (
                  <ConnectButton provider="tiktok" label="Connect TikTok" />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Not available yet: the platform owner has not finished setting it up.
                  </p>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      <section
        aria-label="Connected accounts"
        className="overflow-hidden rounded-xl border bg-card"
      >
        <header className="border-b bg-muted/40 px-4 py-2.5">
          <h2 className="text-sm font-medium">Connected</h2>
        </header>
        {accounts.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            No accounts connected yet. Choose a channel above to bring its messages into your inbox.
          </p>
        ) : (
          <ul className="divide-y">
            {accounts.map((account) => (
              <li
                key={account.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
              >
                <Avatar name={account.name} className="size-9 text-xs" />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{account.name}</span>
                    <Badge variant="outline">{PLATFORM_LABELS[account.platform]}</Badge>
                    <Badge variant={account.status === 'active' ? 'secondary' : 'destructive'}>
                      {ACCOUNT_STATUS_LABELS[account.status] ?? account.status}
                    </Badge>
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {account.username
                      ? account.platform === 'whatsapp' || account.platform === 'email'
                        ? `${account.username}, `
                        : `@${account.username}, `
                      : ''}
                    {account.conversations}{' '}
                    {account.conversations === 1 ? 'conversation' : 'conversations'}, connected{' '}
                    {formatDateTime(ctx, account.connectedAt)}
                  </p>
                  {account.platform === 'whatsapp' && account.coexistence && (
                    <p className="text-sm text-muted-foreground">
                      Also used in the WhatsApp Business app
                      {account.historySync && HISTORY_SYNC_LABELS[account.historySync]
                        ? `, ${HISTORY_SYNC_LABELS[account.historySync]}${
                            account.historySync === 'in_progress' &&
                            account.historyProgress !== null
                              ? ` (${account.historyProgress}%)`
                              : ''
                          }`
                        : ''}
                    </p>
                  )}
                  {account.lastError && (
                    <p className="text-sm text-destructive-text">{account.lastError}</p>
                  )}
                  {account.platform === 'whatsapp' && (
                    <Link
                      href="/settings/whatsapp-templates"
                      className="text-sm text-primary underline-offset-4 hover:underline"
                    >
                      Message templates
                    </Link>
                  )}
                </div>
                <DisconnectButton accountId={account.id} name={account.name} />
                {mailboxes.has(account.id) && (
                  <div className="w-full sm:pl-13">
                    <MailboxStatus canManage mailbox={mailboxes.get(account.id)!} />
                  </div>
                )}
                {account.platform === 'livechat' && account.widgetKey && (
                  <div className="w-full sm:pl-13">
                    <ChatWidgetSettings
                      appUrl={appUrl}
                      accountId={account.id}
                      widgetKey={account.widgetKey}
                      name={account.name}
                      settings={account.settings}
                    />
                  </div>
                )}
                {(crm || helpdesk) && (
                  <div className="w-full sm:pl-13">
                    <AccountLeadSetting
                      accountId={account.id}
                      settings={account.settings}
                      sources={sources}
                      contactLabel={ctx.tenant.labels.contact.singular}
                      crm={crm}
                      helpdesk={helpdesk}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
