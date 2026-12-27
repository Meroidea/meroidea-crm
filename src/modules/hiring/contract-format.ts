/**
 * Contract wording is stored as plain text with a few marks, so what was signed can be read back
 * years later without this system:
 *
 *   # Title      ## Heading      - list item      | Label | Value      [[still to fill in]]
 *
 * and paragraphs separated by blank lines.
 */
export type ContractBlock =
  | { kind: 'title' | 'heading' | 'paragraph'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'terms'; rows: { label: string; value: string }[] };

export function parseContract(body: string): ContractBlock[] {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block): ContractBlock => {
      if (block.startsWith('# ')) return { kind: 'title', text: block.slice(2) };
      if (block.startsWith('## ')) return { kind: 'heading', text: block.slice(3) };
      const lines = block.split('\n');
      if (lines.every((line) => line.startsWith('- '))) {
        return { kind: 'list', items: lines.map((line) => line.slice(2)) };
      }
      if (lines.every((line) => line.startsWith('| '))) {
        return {
          kind: 'terms',
          rows: lines.map((line) => {
            const [label = '', ...value] = line.slice(2).split(' | ');
            return { label, value: value.join(' | ') };
          }),
        };
      }
      return { kind: 'paragraph', text: block };
    });
}

/** Text someone typed, on one line and with nothing in it that could be read as a mark. */
export const plainText = (value: string): string =>
  value
    .replace(/\[\[|\]\]/g, '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:#+|[-*•])\s+)+/, '');

/** The same for text of several lines, one item for each line that says something. */
export const plainLines = (value: string): string[] =>
  value.split('\n').map(plainText).filter(Boolean);

/** A detail still to be filled in, shown marked in the preview. */
export const blank = (label: string) => `[[${label}]]`;

export const hasBlanks = (body: string) => /\[\[[^\]]+\]\]/.test(body);

/** Splits text around its unfilled details. Odd entries are the names of the blanks. */
export const splitBlanks = (text: string): string[] => text.split(/\[\[([^\]]+)\]\]/);
