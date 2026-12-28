'use client';

import { Bell, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { markNotificationsReadAction } from '@/modules/notifications/actions';
import { NoticeCard } from '@/modules/notifications/components/notice-card';
import { NOTICES_CHANGED, type NoticeItem } from '@/modules/notifications/events';

/**
 * The person's notices under the bell, over a lightly blurred page (ADR-151). Dismissing one marks it as
 * read; those already dealt with stay behind "Show earlier".
 */
export function NotificationPanel({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [items, setItems] = useState<NoticeItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showsEarlier, setShowsEarlier] = useState(false);
  const [changed, setChanged] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/notifications', {
          cache: 'no-store',
          signal: stop.signal,
        });
        if (!response.ok) throw new Error('not loaded');
        const body = (await response.json()) as { items: NoticeItem[] };
        if (!stop.signal.aborted) setItems(body.items);
      } catch {
        if (!stop.signal.aborted) {
          setError('Your notifications could not be loaded. Close this and try again.');
        }
      }
    })();
    return () => stop.abort();
  }, []);

  const unread = items?.filter((item) => item.unread) ?? [];
  const earlier = items?.filter((item) => !item.unread) ?? [];

  const setUnread = (ids: string[], value: boolean) =>
    setItems(
      (now) =>
        now?.map((item) => (ids.includes(item.id) ? { ...item, unread: value } : item)) ?? null,
    );
  /** Shown as done at once, and put back if it could not be saved. */
  const markRead = async (ids: string[]) => {
    setError(null);
    setUnread(ids, false);
    const saved = await markNotificationsReadAction({ ids })
      .then((result) => result.ok)
      .catch(() => false);
    if (saved) {
      setChanged(true);
      window.dispatchEvent(new Event(NOTICES_CHANGED));
    } else {
      setUnread(ids, true);
      setError('That could not be saved, so it is back in the list. Try again.');
    }
  };
  const close = () => {
    onClose();
    // The page underneath may show the same notices (the dashboard does).
    if (changed) router.refresh();
  };
  const open = async (item: NoticeItem) => {
    if (item.unread) {
      await markNotificationsReadAction({ ids: [item.id] }).catch(() => null);
      window.dispatchEvent(new Event(NOTICES_CHANGED));
    }
    onClose();
    if (item.url) router.push(item.url);
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 animate-in bg-background/20 backdrop-blur-[2px] duration-200 fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Focus rests on the panel, so nothing looks chosen before a person chooses.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement | null)?.focus();
          }}
          className="fixed top-14 right-3 z-50 flex max-h-[calc(100svh-4rem)] w-[min(26rem,calc(100%-1.5rem))] flex-col outline-none md:right-6"
        >
          <div className="mb-1.5 flex items-center gap-1 rounded-2xl bg-card py-1.5 pr-1.5 pl-4 shadow-md">
            <DialogPrimitive.Title className="mr-auto font-semibold tracking-tight">
              Notifications
            </DialogPrimitive.Title>
            {unread.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void markRead(unread.map((item) => item.id))}
              >
                Clear all
              </Button>
            )}
            <DialogPrimitive.Close asChild>
              <Button size="icon" variant="ghost" aria-label="Close notifications">
                <X aria-hidden />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="-mx-2 flex min-h-0 flex-col gap-2.5 overflow-x-hidden overflow-y-auto overscroll-contain px-2 pt-1 pb-4">
            {error && (
              <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
                {error}
              </Notice>
            )}
            {!items && !error && (
              <p role="status" className="rounded-2xl bg-card p-4 text-sm text-muted-foreground">
                Loading your notifications…
              </p>
            )}
            {items && unread.length === 0 && (
              <div className="flex flex-col items-center gap-1 rounded-2xl bg-card p-6 text-center shadow-md">
                <Bell aria-hidden className="mb-1 size-6 text-muted-foreground" />
                <p className="font-medium">You are all caught up</p>
                <p className="text-sm text-muted-foreground">
                  When something needs you, it appears here.
                </p>
              </div>
            )}
            <ul aria-label="New notifications" className="flex flex-col gap-2.5">
              {unread.map((item, index) => (
                <NoticeCard
                  key={item.id}
                  item={item}
                  index={index}
                  onOpen={open}
                  onDismiss={(id) => void markRead([id])}
                />
              ))}
            </ul>
            {earlier.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="self-center bg-card shadow-md"
                aria-expanded={showsEarlier}
                onClick={() => setShowsEarlier(!showsEarlier)}
              >
                {showsEarlier ? 'Hide earlier' : 'Show earlier'}
              </Button>
            )}
            {showsEarlier && (
              <ul aria-label="Earlier notifications" className="flex flex-col gap-2.5">
                {earlier.map((item, index) => (
                  <NoticeCard
                    key={item.id}
                    item={item}
                    index={index}
                    onOpen={open}
                    onDismiss={() => undefined}
                  />
                ))}
              </ul>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
