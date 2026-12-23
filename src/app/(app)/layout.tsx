import Link from 'next/link';
import { after } from 'next/server';
import type { ReactNode } from 'react';

import { BrandMark, BrandTheme } from '@/components/brand/brand-mark';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { HeaderBackLink } from '@/components/layout/back-link';
import { DotBackground } from '@/components/layout/dot-background';
import { NotificationBell } from '@/components/layout/notification-bell';
import { PrivacyBlurToggle } from '@/components/layout/privacy-blur-toggle';
import { UserMenu } from '@/components/layout/user-menu';
import { PageLoader } from '@/components/motion/page-loader';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { AssistantDrawer } from '@/modules/ai/components/assistant-drawer';
import { CommandBar } from '@/modules/search/components/command-bar';
import { getMyName } from '@/modules/members/queries';
import { sweepIfDue } from '@/modules/notifications/alerts';
import { getWorkspaceBrand } from '@/modules/settings/branding';
import { countUnread } from '@/modules/notifications/queries';
import { SupportBanner } from '@/modules/platform/components/platform-tools';
import { syncDueMailboxes } from '@/modules/social/mailbox-sync';
import { drainWebhookDeliveries } from '@/modules/webhooks/outbound';
import { isAiConfigured } from '@/server/ai';
import { hasPermission, requireTenantContext } from '@/server/context';
import { getPlatformAdmin } from '@/server/platform';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const ctx = await requireTenantContext();
  const showAssistant = hasPermission(ctx, 'ai.use') && isAiConfigured();
  const [platformAdmin, unread, name, brand] = await Promise.all([
    getPlatformAdmin(),
    countUnread(ctx),
    getMyName(ctx),
    getWorkspaceBrand(ctx),
  ]);
  // Keeps SLA alerts current between the scheduler's daily runs; never slows the page.
  if (ctx.tenant.features.some((key) => key === 'contacts' || key === 'staff')) {
    after(() => sweepIfDue(ctx.tenantId).catch(() => undefined));
  }
  // Webhook retries come due between changes; sending them while people work needs no queue.
  if (ctx.tenant.features.includes('webhooks')) {
    after(() =>
      drainWebhookDeliveries({ tenantId: ctx.tenantId, limit: 10 }).catch(() => undefined),
    );
  }
  // The business's own mailboxes are read while its people use the app: at most every two
  // minutes each, after the page is sent (ADR-117). The daily run covers quiet days.
  if (ctx.tenant.features.includes('email_channel')) {
    after(() =>
      syncDueMailboxes({ tenantId: ctx.tenantId, deadlineMs: 20_000 }).catch(() => undefined),
    );
  }

  return (
    <TooltipProvider delayDuration={0}>
      <BrandTheme color={brand.color} />
      <SidebarProvider>
        <AppSidebar
          labels={ctx.tenant.labels}
          workspaceName={ctx.tenant.name}
          brand={{ slug: ctx.tenant.slug, logoVersion: brand.logoVersion, color: brand.color }}
          permissions={[...ctx.grants.keys()]}
          features={ctx.tenant.features}
        />
        {/* Transparent, so the page shows the same dotted background as the public site. */}
        <SidebarInset className="min-w-0 bg-transparent">
          <DotBackground />
          {ctx.isSupport && (
            <SupportBanner tenantId={ctx.tenantId} businessName={ctx.tenant.name} />
          )}
          <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur">
            <SidebarTrigger className="-ml-1" />
            <HeaderBackLink />
            <div className="ml-auto flex items-center gap-1">
              <CommandBar
                // A new business starts with an empty box, like MeroAI's panel.
                key={ctx.tenantId}
                labels={ctx.tenant.labels}
                permissions={[...ctx.grants.keys()]}
                features={ctx.tenant.features}
                isAdmin={ctx.roleKey === 'owner'}
                currentUserId={ctx.userId}
                meroAI={showAssistant}
              />
              {platformAdmin && !ctx.isSupport && (
                <Link
                  href="/platform"
                  className="mr-2 text-sm text-primary underline-offset-4 hover:underline"
                >
                  Platform
                </Link>
              )}
              <NotificationBell unread={unread} />
              <PrivacyBlurToggle />
              <UserMenu name={name} email={ctx.email} roleName={ctx.roleName} />
            </div>
          </header>
          {/* Room at the end of every page, so MeroAI's launcher never covers the last row; not
              under a full-screen page (the document editor), which hides the launcher. */}
          <main
            className={cn(
              'relative min-w-0 flex-1 p-4 md:p-6',
              showAssistant &&
                'pb-24 has-[>[data-full-screen]]:pb-4 md:pb-28 md:has-[>[data-full-screen]]:pb-6',
            )}
          >
            {/* A business with its own logo or colour sees its own mark, not Meroidea's (ADR-122). */}
            <PageLoader shape="workspace">
              {(brand.logoVersion || brand.color) && (
                <BrandMark
                  name={ctx.tenant.name}
                  slug={ctx.tenant.slug}
                  logoVersion={brand.logoVersion}
                  color={brand.color}
                  className="size-12 text-xl"
                />
              )}
            </PageLoader>
            {children}
          </main>
          {showAssistant && (
            <AssistantDrawer
              // A new business means a new drawer: a conversation never follows a person
              // from one business into another (ADR-074).
              key={ctx.tenantId}
              contactLabel={ctx.tenant.labels.contact.singular}
              currentUserId={ctx.userId}
              abilities={{
                invoices: hasPermission(ctx, 'invoices.manage'),
                rosters: hasPermission(ctx, 'rosters.manage'),
                contacts: hasPermission(ctx, 'contacts.view'),
                nextActions:
                  hasPermission(ctx, 'opportunities.view') || hasPermission(ctx, 'tasks.view'),
                saveNotes: hasPermission(ctx, 'activities.create'),
                tasks: hasPermission(ctx, 'tasks.manage'),
                reviewTasks: hasPermission(ctx, 'tasks.view'),
              }}
            />
          )}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
