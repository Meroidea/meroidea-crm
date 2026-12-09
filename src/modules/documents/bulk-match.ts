/**
 * Suggests which checklist requirement each file of a bulk upload answers, from the file's name
 * (ADR-106 §15). Only a suggestion: the person sees every match and can change it before
 * anything uploads, and each file still goes through the one-file checks. Pure; runs in the
 * browser.
 */

export type MatchCandidate = {
  id: string;
  typeName: string;
  itemTitle: string | null;
  /** Still waiting for a file (pending or rejected): preferred when names tie. */
  open: boolean;
};

// Words that say nothing about which document a file is.
const NOISE = new Set([
  'a',
  'an',
  'and',
  'copy',
  'doc',
  'document',
  'documents',
  'file',
  'final',
  'for',
  'image',
  'img',
  'of',
  'page',
  'pdf',
  'photo',
  'scan',
  'scanned',
  'the',
]);

export function nameTokens(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2 && !/^\d+$/.test(token) && !NOISE.has(token));
}

// "cert" answers "certificate" and "transcripts" answers "transcript"; short words must be exact.
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.startsWith(short);
}

function matched(wanted: string[], have: string[]): number {
  return wanted.filter((word) => have.some((token) => sameWord(word, token))).length;
}

/**
 * The requirement a file most likely answers, or null when nothing fits well enough or two fit
 * equally. Most of the type's words must appear in the file name; the item's title, then a
 * requirement still waiting for its file, break ties.
 */
export function suggestRequirement(fileName: string, candidates: MatchCandidate[]): string | null {
  const have = nameTokens(fileName);
  if (have.length === 0) return null;
  const scored = candidates
    .map((candidate) => {
      const wanted = nameTokens(candidate.typeName);
      const hits = matched(wanted, have);
      return {
        id: candidate.id,
        fit: wanted.length > 0 && hits > 0 && hits * 2 >= wanted.length ? hits / wanted.length : 0,
        item: candidate.itemTitle ? matched(nameTokens(candidate.itemTitle), have) : 0,
        open: candidate.open ? 1 : 0,
      };
    })
    .filter((entry) => entry.fit > 0)
    .sort((a, b) => b.fit - a.fit || b.item - a.item || b.open - a.open);
  const [best, next] = scored;
  if (!best) return null;
  if (next && next.fit === best.fit && next.item === best.item && next.open === best.open) {
    return null;
  }
  return best.id;
}
