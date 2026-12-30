'use client';

import Link from 'next/link';
import { useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import { Notice } from '@/components/ui/notice';
import { cn } from '@/lib/utils';
import type { NoticeItem } from '@/modules/notifications/events';

/** How far a card is swiped before letting go dismisses it. */
const SWIPE_PX = 90;
/** Matches the card's leaving transition. */
const LEAVE_MS = 180;

/** One notice. Opens what it is about; an unread one is dismissed with its button or a swipe. */
export function NoticeCard({
  item,
  index,
  onOpen,
  onDismiss,
}: {
  item: NoticeItem;
  index: number;
  onOpen: (item: NoticeItem) => Promise<void>;
  onDismiss: (id: string) => void;
}) {
  const [shift, setShift] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const start = useRef<number | null>(null);
  const swiped = useRef(false);

  const dismiss = () => {
    if (leaving) return;
    setLeaving(true);
    setTimeout(() => onDismiss(item.id), LEAVE_MS);
  };
  const letGo = () => {
    start.current = null;
    if (Math.abs(shift) >= SWIPE_PX) dismiss();
    else setShift(0);
  };
  const swipe = item.unread && {
    onPointerDown: (event: PointerEvent) => {
      swiped.current = false;
      if (event.pointerType === 'touch') start.current = event.clientX;
    },
    onPointerMove: (event: PointerEvent) => {
      if (start.current === null) return;
      const moved = event.clientX - start.current;
      if (Math.abs(moved) > 8) swiped.current = true;
      if (swiped.current) setShift(moved);
    },
    onPointerUp: letGo,
    // The browser took over, to scroll the list.
    onPointerCancel: () => {
      start.current = null;
      setShift(0);
    },
    // Letting go of a swipe is not a tap.
    onClickCapture: (event: MouseEvent) => {
      if (!swiped.current) return;
      swiped.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };

  const open = (event: MouseEvent) => {
    // A new tab or window opens as any link does.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (isOpening) return;
    setIsOpening(true);
    void onOpen(item);
  };

  return (
    <li
      className="animate-in duration-200 fade-in-0 fill-mode-backwards slide-in-from-top-3 motion-reduce:animate-none"
      style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
    >
      <div
        {...swipe}
        className={cn(
          'touch-pan-y',
          // Follows the finger while it is being swiped.
          (shift === 0 || leaving) && 'transition duration-200 motion-reduce:transition-none',
          leaving && 'opacity-0',
        )}
        style={{
          transform: leaving
            ? `translateX(${shift < 0 ? '-110%' : '110%'})`
            : shift
              ? `translateX(${shift}px)`
              : undefined,
        }}
      >
        <Notice
          tone={item.tone}
          aria-busy={isOpening}
          className={cn(
            'relative shadow-md',
            item.url && 'transition hover:brightness-[0.98]',
            !item.unread && 'border-border bg-card',
            isOpening && 'opacity-70',
          )}
          onDismiss={item.unread ? dismiss : undefined}
          dismissLabel={`Dismiss: ${item.title}`}
          title={
            item.url ? (
              <Link
                href={item.url}
                prefetch={false}
                draggable={false}
                onClick={open}
                className="outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {item.title}
              </Link>
            ) : (
              item.title
            )
          }
        >
          {item.body && <p>{item.body}</p>}
          <p className="text-xs first-letter:uppercase" title={item.at}>
            {item.when}
          </p>
        </Notice>
      </div>
    </li>
  );
}
