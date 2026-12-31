'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';
import { markNotificationsReadAction } from '@/modules/notifications/actions';
import { NoticeCard } from '@/modules/notifications/components/notice-card';
import { NOTICES_CHANGED, type NoticeItem } from '@/modules/notifications/events';

/** How long a new notice shows by itself, and its fade. */
const SHOWN_MS = 3_000;
const FADE_MS = 200;

/**
 * Notices that have just arrived, under the bell for three seconds (ADR-151). Left alone they go
 * and stay unread under the bell; pointing at one, or reaching it with the keyboard, keeps it.
 */
export function NoticePopups({
  items,
  onGone,
}: {
  items: NoticeItem[];
  onGone: (ids: string[]) => void;
}) {
  const router = useRouter();
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (items.length === 0 || held) return;
    const fade = setTimeout(() => setLeaving(true), SHOWN_MS);
    const gone = setTimeout(() => {
      setLeaving(false);
      onGone(items.map((item) => item.id));
    }, SHOWN_MS + FADE_MS);
    return () => {
      clearTimeout(fade);
      clearTimeout(gone);
      setLeaving(false);
    };
  }, [items, held, onGone]);

  const answer = async (id: string) => {
    // Not saved: it is still unread under the bell.
    await markNotificationsReadAction({ ids: [id] }).catch(() => null);
    window.dispatchEvent(new Event(NOTICES_CHANGED));
  };
  const remove = (id: string) => {
    setHeld(false);
    onGone([id]);
  };

  return (
    <div
      // Announced as they arrive. A group, not a status: these hold links and buttons.
      role="group"
      aria-live="polite"
      aria-label="New notifications"
      className="pointer-events-none fixed top-14 right-3 z-40 w-[min(26rem,calc(100%-1.5rem))] md:right-6"
    >
      {items.length > 0 && (
        <ul
          className={cn(
            'pointer-events-auto flex flex-col gap-2.5 transition-opacity duration-200',
            leaving && 'opacity-0',
          )}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          {items.map((item, index) => (
            <NoticeCard
              key={item.id}
              item={item}
              index={index}
              onOpen={async (opened) => {
                await answer(opened.id);
                remove(opened.id);
                if (opened.url) router.push(opened.url);
              }}
              onDismiss={(id) => {
                remove(id);
                void answer(id);
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
