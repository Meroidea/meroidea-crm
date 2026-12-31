import 'server-only';

import { formatDateTime, formatRelative } from '@/lib/format';
import type { TenantContext } from '@/server/context';

import type { NoticeItem } from './events';
import type { NotificationRow } from './queries';
import { noticeToneFor } from './tone';

/** A notice as the browser shows it (ADR-151). */
export function toNoticeItem(ctx: TenantContext, row: NotificationRow): NoticeItem {
  return {
    id: row.id,
    tone: noticeToneFor(row.type),
    title: row.title,
    body: row.body,
    // Only ever a page of this app.
    url: row.url && /^\/(?![/\\])/.test(row.url) ? row.url : null,
    unread: row.readAt === null,
    raisedAt: row.createdAt.getTime(),
    when: formatRelative(row.createdAt),
    at: formatDateTime(ctx, row.createdAt),
  };
}
