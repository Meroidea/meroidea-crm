import 'server-only';

import { serverEnv } from '@/server/env';

/**
 * The origin of the document editor site (ADR-108), or null when none is set up. The editor is a
 * static site of its own, shown in a frame; documents reach it from the page by postMessage.
 */
export function documentEditorOrigin(): string | null {
  return serverEnv().DOCUMENT_EDITOR_URL ?? null;
}
