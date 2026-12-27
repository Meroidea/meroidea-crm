import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * Guards for two non-negotiable rules in .claude/CLAUDE.md that a reviewer can easily miss:
 * rule 3 (no industry words in core code) and rule 7 (every new table gets RLS enabled in the
 * change that creates it).
 */

const ROOT = join(__dirname, '..', '..');

function filesUnder(dir: string, pattern: RegExp): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && pattern.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

describe('rule 3: no industry words in core code', () => {
  // Words from the founding business's industry. They belong in a tenant's labels, stages,
  // custom fields and seed data, never in src/.
  const INDUSTRY_WORDS =
    /\b(students?|universit(?:y|ies)|ielts|visas?|enrolments?|coe|toefl|pte)\b/i;

  /**
   * An employer in any industry has to check a worker's right to work, and the owner asked for the
   * document by this name (ADR-133). Only the staff file's own list of document kinds may use it.
   */
  const RIGHT_TO_WORK = { file: 'src/modules/staff-files/catalog.ts', word: /\bvisa\b/gi };

  it('src/ holds none of them', () => {
    const offenders = filesUnder('src', /\.(ts|tsx)$/).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${file.slice(ROOT.length + 1)}:${i + 1}` }))
        .filter(({ line, at }) =>
          INDUSTRY_WORDS.test(
            at.startsWith(`${RIGHT_TO_WORK.file}:`) ? line.replace(RIGHT_TO_WORK.word, '') : line,
          ),
        )
        .map(({ at, line }) => `${at}  ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe('rule 7: a new table has RLS enabled in the change that creates it', () => {
  // drizzle-kit writes the table; the hand-written policies go in the `--custom` migration made
  // right after it (rule 6). Drizzle applies pending migrations in one transaction, so a table
  // and its RLS land together. tests/db checks the live database; this catches it before CI.
  it('every CREATE TABLE is matched by ENABLE ROW LEVEL SECURITY in the same or the next migration', () => {
    const files = filesUnder('drizzle', /^\d{4}_.*\.sql$/).sort();
    const sqlOf = files.map((file) => readFileSync(file, 'utf8'));
    const enabledIn = (sql: string) =>
      new Set(
        [
          ...sql.matchAll(
            /alter\s+table\s+(?:only\s+)?(?:"?public"?\.)?"?([a-z0-9_]+)"?\s+enable\s+row\s+level\s+security/gi,
          ),
        ].map((m) => (m[1] ?? '').toLowerCase()),
      );
    // A loop over a list of quoted names, as in 0056: `foreach t in array array['a', 'b']`.
    const loopedIn = (sql: string) =>
      /enable\s+row\s+level\s+security/i.test(sql) && /foreach|for\s+\w+\s+in/i.test(sql)
        ? new Set([...sql.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1] ?? ''))
        : new Set<string>();

    const missing: string[] = [];
    files.forEach((file, i) => {
      const here = sqlOf[i] ?? '';
      const next = sqlOf[i + 1] ?? '';
      const covered = new Set([
        ...enabledIn(here),
        ...enabledIn(next),
        ...loopedIn(here),
        ...loopedIn(next),
      ]);
      for (const m of here.matchAll(
        /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z0-9_]+)"?/gi,
      )) {
        const table = (m[1] ?? '').toLowerCase();
        if (!covered.has(table)) missing.push(`${file.slice(file.lastIndexOf('/') + 1)}: ${table}`);
      }
    });
    expect(missing).toEqual([]);
  });
});
