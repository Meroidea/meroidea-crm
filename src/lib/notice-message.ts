export type NoticeTone = 'success' | 'error' | 'warning' | 'info';

/** What to tell someone after they did something, and how it went. Shown by `MessageNotice`. */
export type NoticeMessage = { tone: NoticeTone; text: string };

export const succeeded = (text: string): NoticeMessage => ({ tone: 'success', text });
export const failed = (text: string): NoticeMessage => ({ tone: 'error', text });
/** It worked, but something about it needs their attention. */
export const warned = (text: string): NoticeMessage => ({ tone: 'warning', text });
export const informed = (text: string): NoticeMessage => ({ tone: 'info', text });
