'use client';

import { X } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';

import type { NoticeMessage, NoticeTone } from '@/lib/notice-message';
import { cn } from '@/lib/utils';

const TONES: Record<NoticeTone, { card: string; icon: string }> = {
  success: { card: 'bg-notice-success', icon: 'text-notice-success-icon' },
  error: { card: 'bg-notice-error', icon: 'text-notice-error-icon' },
  warning: { card: 'bg-notice-warning', icon: 'text-notice-warning-icon' },
  info: { card: 'bg-notice-info', icon: 'text-notice-info-icon' },
};

/** A solid shape with a white mark. Each tone has its own mark, so colour is never the only sign. */
function NoticeIcon({ tone, className }: { tone: NoticeTone; className?: string }) {
  const mark = {
    fill: 'none',
    stroke: 'white',
    strokeWidth: 2.2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn(TONES[tone].icon, className)}>
      {tone === 'error' ? (
        <>
          <path
            d="M10.1 3.9 2.3 17.3A2.2 2.2 0 0 0 4.2 20.6h15.6a2.2 2.2 0 0 0 1.9-3.3L13.9 3.9a2.2 2.2 0 0 0-3.8 0Z"
            fill="currentColor"
          />
          <path d="M12 9v4.2M12 16.8v.1" {...mark} />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          {tone === 'success' && <path d="m7.8 12.4 2.9 2.8 5.5-6" {...mark} />}
          {tone === 'warning' && <path d="M12 7v5.6M12 16.8v.1" {...mark} />}
          {tone === 'info' && <path d="M12 11.4V17M12 7.2v.1" {...mark} />}
        </>
      )}
    </svg>
  );
}

/**
 * The one card every notification uses (docs/design-system.md, ADR-132): a tinted card with its
 * icon in a white circle, a bold title and a quieter description. A message with no title is
 * shown on its own.
 *
 * Give `onDismiss` when the message lives in state, so closing clears it and the same message can
 * show again. `dismissible` hides the card until the page is next opened; use it only for a
 * notice that comes with the page. Leave both out when the person must act on it.
 */
export function Notice({
  tone,
  title,
  children,
  action,
  size = 'default',
  onDismiss,
  dismissible = false,
  dismissLabel = 'Close this notice',
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'title'> & {
  tone: NoticeTone;
  title?: ReactNode;
  /** Buttons or links under the text. */
  action?: ReactNode;
  /** `sm` for a row, a side panel or a chat, where the full card would not fit. */
  size?: 'default' | 'sm';
  onDismiss?: () => void;
  dismissible?: boolean;
  /** Says what the close button closes, when several notices are shown together. */
  dismissLabel?: string;
}) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  const small = size === 'sm';

  return (
    <div
      data-slot="notice"
      data-tone={tone}
      className={cn(
        'flex w-full min-w-0 items-start border border-card text-left text-foreground shadow-sm',
        small ? 'gap-2 rounded-xl p-2 text-xs' : 'gap-3 rounded-2xl p-3 text-sm',
        TONES[tone].card,
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full bg-card',
          small ? 'size-6' : 'size-9',
        )}
      >
        <NoticeIcon tone={tone} className={small ? 'size-4' : 'size-5'} />
      </span>
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col justify-center gap-0.5 self-center wrap-anywhere',
          small ? 'min-h-6' : 'min-h-9',
        )}
      >
        {title && <div className="font-semibold">{title}</div>}
        {children && (
          <div className={title ? 'text-muted-foreground' : 'font-medium'}>{children}</div>
        )}
        {action && <div className="mt-2 flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      {(onDismiss || dismissible) && (
        <button
          type="button"
          aria-label={dismissLabel}
          onClick={() => (onDismiss ? onDismiss() : setClosed(true))}
          className={cn(
            // Above a title whose link covers the whole card.
            'relative z-10 flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
            small ? 'size-6' : 'size-7',
          )}
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}

/** The message a form or button left behind after it ran, or nothing. */
export function MessageNotice({
  message,
  onDismiss,
  className,
}: {
  message: NoticeMessage | null;
  onDismiss: () => void;
  className?: string;
}) {
  if (!message) return null;
  return (
    <Notice
      tone={message.tone}
      role={message.tone === 'error' ? 'alert' : 'status'}
      onDismiss={onDismiss}
      className={className}
    >
      {message.text}
    </Notice>
  );
}
