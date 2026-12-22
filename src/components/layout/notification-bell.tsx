'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { NOTICES_CHANGED } from '@/modules/notifications/events';

const EVERY_MS = 60_000;

/**
 * Header link to the notifications page, with the unread count. While the tab is in view it asks
 * for the count again every minute, so a customer's message shows on any page (ADR-128).
 */
export function NotificationBell({ unread: fromPage }: { unread: number }) {
  const [unread, setUnread] = useState(fromPage);
  // A page load or refresh brings a newer count than the last check.
  const [seen, setSeen] = useState(fromPage);
  if (seen !== fromPage) {
    setSeen(fromPage);
    setUnread(fromPage);
  }

  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/notifications/unread', { cache: 'no-store' });
        if (!response.ok) return;
        const body = (await response.json()) as { unread?: unknown };
        if (!stopped && typeof body.unread === 'number') setUnread(body.unread);
      } catch {
        // Offline or signed out: the next check, or the next page, puts it right.
      }
    };
    const run = () => void check();
    const timer = setInterval(run, EVERY_MS);
    document.addEventListener('visibilitychange', run);
    window.addEventListener(NOTICES_CHANGED, run);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener(NOTICES_CHANGED, run);
    };
  }, []);

  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link href="/notifications" aria-label={label} title={label}>
        <Bell aria-hidden />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Link>
    </Button>
  );
}
