import type { DocumentWordBlock } from './types';

/*
 * Markdown, as MeroAI writes it, turned into plain blocks (ADR-112): headings, paragraphs, lists
 * and tables of plain words, with **bold** kept as the only mark. Links become their words, and
 * pictures and HTML disappear, so nothing here can carry markup. Used on the server for writing
 * that goes into a document, and in the browser to show MeroAI's answers.
 */

/** The most one answer may write: about 15,000 words. */
const MAX_WORD_CHARS = 100_000;
const MAX_WORD_BLOCKS = 600;

export const clean = (text: string | null | undefined) =>
  (text ?? '')
    // Control characters other than tabs and new lines never belong in a document.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();

/**
 * Plain words from Markdown inline marks: **bold** stays (the editor makes it bold); links
 * become their words, pictures and HTML tags disappear, other marks are dropped.
 */
function inlineText(text: string): string {
  return (
    text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/__([^_\n]+)__/g, '**$1**')
      // *word* and _word_ are emphasis: the editor writes them plain.
      .replace(/(^|[^*\w])\*(?!\*)([^*\n]+?)\*(?!\*)/g, '$1$2')
      .replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, '$1$2')
      .replace(/`([^`\n]*)`/g, '$1')
      .replace(/[ \t]+/g, ' ')
      .trim()
  );
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*+•](?:\s+(.*))?$/;
const NUMBERED = /^\s*\d{1,3}[.)](?:\s+(.*))?$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const RULE = /^\s*(?:[-*_]\s*){3,}$/;

/** Turns the model's Markdown into the plain blocks the editor writes, within the limits. */
export function markdownToBlocks(markdown: string): DocumentWordBlock[] {
  const lines = clean(markdown)
    .split('\n')
    .filter((line) => !/^\s*```/.test(line));
  const blocks: DocumentWordBlock[] = [];
  let paragraph: string[] = [];
  let list: { kind: 'bullets' | 'numbered'; items: string[] } | null = null;
  let table: string[][] | null = null;

  const flush = () => {
    if (paragraph.length > 0) {
      const text = paragraph.map(inlineText).filter(Boolean).join('\n');
      if (text) blocks.push({ kind: 'paragraph', text, align: null });
      paragraph = [];
    }
    if (list) {
      const items = list.items.map(inlineText).filter(Boolean);
      if (items.length > 0) blocks.push({ kind: list.kind, items });
      list = null;
    }
    if (table) {
      const rows = table.filter((row) => row.some(Boolean));
      const width = Math.min(12, Math.max(0, ...rows.map((row) => row.length)));
      if (rows.length > 0 && width > 0) {
        blocks.push({
          kind: 'table',
          rows: rows.slice(0, 60).map((row) => [...row, ...Array(width).fill('')].slice(0, width)),
        });
      }
      table = null;
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/^\s*>\s?/, '');
    if (!line.trim() || RULE.test(line)) {
      flush();
      continue;
    }
    if (TABLE_ROW.test(line)) {
      if (!table) flush();
      if (TABLE_RULE.test(line)) continue;
      table ??= [];
      table.push(
        line
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((cell) => inlineText(cell).slice(0, 500)),
      );
      continue;
    }
    if (table) flush();
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = Math.min(3, heading[1]!.length);
      const text = inlineText(heading[2]!).replace(/\*\*/g, '');
      if (text) blocks.push({ kind: `heading${level}` as 'heading1', text });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const kind = bullet ? 'bullets' : 'numbered';
      if (paragraph.length > 0 || (list && list.kind !== kind)) flush();
      list ??= { kind, items: [] };
      list.items.push((bullet ?? numbered)![1] ?? '');
      continue;
    }
    if (list && /^\s{2,}\S/.test(raw)) {
      // An indented line carries on the list item above it.
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (list) flush();
    paragraph.push(line);
  }
  flush();

  const kept: DocumentWordBlock[] = [];
  let chars = 0;
  for (const block of blocks) {
    chars += JSON.stringify(block).length;
    if (chars > MAX_WORD_CHARS || kept.length >= MAX_WORD_BLOCKS) break;
    kept.push(block);
  }
  return kept;
}

/** Words in the writing, as a person would count them. */
export function countWords(blocks: DocumentWordBlock[]): number {
  let words = 0;
  for (const block of blocks) {
    const parts =
      'text' in block ? [block.text] : 'items' in block ? block.items : block.rows.flat();
    for (const part of parts) words += part.replace(/\*\*/g, '').match(/\S+/g)?.length ?? 0;
  }
  return words;
}
