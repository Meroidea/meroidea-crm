import type { NoticeTone } from '@/lib/notice-message';

/** Fired on `window` when the person's notices changed on this page, so the bell counts again. */
export const NOTICES_CHANGED = 'meroidea:notices-changed';

/** In an address, opens the panel under the bell: `/my-day?notifications=open` (ADR-151). */
export const NOTICES_PARAM = 'notifications';

/** One notice as the panel shows it. */
export type NoticeItem = {
  id: string;
  tone: NoticeTone;
  title: string;
  body: string | null;
  url: string | null;
  unread: boolean;
  /** When it was raised, or raised again: tells a new one from one already shown. */
  raisedAt: number;
  /** "5 minutes ago", and the exact time. */
  when: string;
  at: string;
};
