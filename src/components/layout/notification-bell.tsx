'use client';

import { Bell } from 'lucide-react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { NotificationPanel } from '@/modules/notifications/components/notification-panel';
import { NoticePopups } from '@/modules/notifications/components/notice-popups';
import { NOTICES_CHANGED, NOTICES_PARAM, type NoticeItem } from '@/modules/notifications/events';

const EVERY_MS = 30_000;
/** Several arriving together: the newest show, and the rest wait under the bell. */
const MAX_POPUPS = 3;

type Check = { now: number; unread: number; latest: NoticeItem[] };
const shownKey = (item: NoticeItem) => `${item.id}:${item.raisedAt}`;

/**
 * Opens the person's notices over the page, with the unread count. While the tab is in view it
 * asks again every half minute, and what has arrived since pops up below for a moment (ADR-151).
 */
export function NotificationBell({ unread: fromPage }: { unread: number }) {
  const [unread, setUnread] = useState(fromPage);
  const [opened, setOpened] = useState(false);
  const pathname = usePathname();
  const params = useSearchParams();
  const fromLink = params.get(NOTICES_PARAM) === 'open';
  const isOpen = opened || fromLink;
  const [popups, setPopups] = useState<NoticeItem[]>([]);
  const gone = useCallback(
    (ids: string[]) => setPopups((now) => now.filter((item) => !ids.includes(item.id))),
    [],
  );
  // For the check below, which outlives a render.
  const looking = useRef({ isOpen, pathname });
  useEffect(() => {
    looking.current = { isOpen, pathname };
  }, [isOpen, pathname]);
  // A page load or refresh brings a newer count than the last check.
  const [seen, setSeen] = useState(fromPage);
  if (seen !== fromPage) {
    setSeen(fromPage);
    setUnread(fromPage);
  }

  useEffect(() => {
    let stopped = false;
    // What was waiting before this page opened is under the bell already: only later ones pop up.
    let since: number | null = null;
    const shown = new Set<string>();
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/notifications/unread', { cache: 'no-store' });
        if (!response.ok) return;
        const body = (await response.json()) as Check;
        if (stopped) return;
        setUnread(body.unread);
        const start = (since ??= body.now);
        const arrived = body.latest.filter(
          (item) => item.raisedAt > start && !shown.has(shownKey(item)),
        );
        for (const item of arrived) shown.add(shownKey(item));
        // Not over the open list, and not about the page someone is already on.
        const { isOpen: listOpen, pathname: here } = looking.current;
        const fresh = arrived.filter((item) => item.url?.split(/[?#]/)[0] !== here);
        if (listOpen || fresh.length === 0) return;
        setPopups((now) =>
          [...fresh, ...now.filter((old) => !fresh.some((item) => item.id === old.id))].slice(
            0,
            MAX_POPUPS,
          ),
        );
      } catch {
        // Offline or signed out: the next check, or the next page, puts it right.
      }
    };
    const run = () => void check();
    run();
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

  const close = () => {
    setOpened(false);
    if (!fromLink) return;
    const rest = new URLSearchParams(params);
    rest.delete(NOTICES_PARAM);
    window.history.replaceState(null, '', rest.size > 0 ? `${pathname}?${rest}` : pathname);
  };

  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => {
          setPopups([]);
          setOpened(true);
        }}
      >
        <Bell aria-hidden />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Button>
      <NoticePopups items={popups} onGone={gone} />
      {isOpen && <NotificationPanel onClose={close} />}
    </>
  );
}
