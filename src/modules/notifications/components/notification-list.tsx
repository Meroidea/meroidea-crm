'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import type { NoticeTone } from '@/lib/notice-message';
import { cn } from '@/lib/utils';
import { markNotificationReadAction } from '@/modules/notifications/actions';

type Item = {
  id: string;
  tone: NoticeTone;
  title: string;
  body: string | null;
  url: string | null;
  unread: boolean;
  when: string;
};

/** One card per notification. Unread ones are tinted; opening or closing one marks it as read. */
export function NotificationList({ items }: { items: Item[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const markRead = (id: string) =>
    startTransition(async () => {
      await markNotificationReadAction({ id });
      router.refresh();
    });
  const open = (item: Item) =>
    startTransition(async () => {
      if (item.unread) await markNotificationReadAction({ id: item.id });
      if (item.url?.startsWith('/')) router.push(item.url);
      else router.refresh();
    });

  return (
    <div className="flex flex-col gap-3">
      {items.some((item) => item.unread) && (
        <Button
          size="sm"
          variant="ghost"
          className="self-end"
          disabled={isPending}
          onClick={() => markRead('all')}
        >
          Mark all as read
        </Button>
      )}
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id}>
            <Notice
              tone={item.tone}
              className={cn(!item.unread && 'border-border bg-card shadow-none')}
              onDismiss={item.unread ? () => markRead(item.id) : undefined}
              title={
                <button
                  type="button"
                  onClick={() => open(item)}
                  className="rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {item.title}
                  {item.unread && <span className="sr-only"> (unread)</span>}
                </button>
              }
            >
              {item.body && <p>{item.body}</p>}
              <p className="text-xs">{item.when}</p>
            </Notice>
          </li>
        ))}
      </ul>
    </div>
  );
}
