import { Bell } from 'lucide-react';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/data/empty-state';
import { PageHeader } from '@/components/data/page-header';
import { Card } from '@/components/ui/card';
import { formatDateTime } from '@/lib/format';
import { NotificationList } from '@/modules/notifications/components/notification-list';
import { listNotifications } from '@/modules/notifications/queries';
import { noticeToneFor } from '@/modules/notifications/tone';
import { requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Notifications' };

export default async function NotificationsPage() {
  const ctx = await requireTenantContext();
  const items = await listNotifications(ctx);

  return (
    <div className="flex w-full max-w-3xl flex-col gap-5">
      <PageHeader
        title="Notifications"
        description="Leads assigned to you, handovers to answer, approvals, overdue work and documents about to expire."
      />
      {items.length === 0 ? (
        <Card className="gap-0 overflow-hidden py-0">
          <EmptyState
            icon={Bell}
            title="You are all caught up"
            description="When something needs you, such as a task, a shift or an approval, it appears here."
          />
        </Card>
      ) : (
        <NotificationList
          items={items.map((item) => ({
            id: item.id,
            tone: noticeToneFor(item.type),
            title: item.title,
            body: item.body,
            url: item.url,
            unread: item.readAt === null,
            when: formatDateTime(ctx, item.createdAt),
          }))}
        />
      )}
    </div>
  );
}
