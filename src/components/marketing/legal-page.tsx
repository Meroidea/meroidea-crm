import type { ReactNode } from 'react';

/*
 * The public legal pages (ADR-108): privacy policy, terms of use and data deletion. One layout so
 * each reads the same way: a title and date, a short summary first (the OAIC recommends a layered
 * policy), a list of sections, then the full text. Plain server-rendered HTML, so Meta's and
 * TikTok's reviewers and crawlers can read it without running scripts.
 */

export type LegalSection = { id: string; title: string; body: ReactNode };

export function LegalPage({
  title,
  updated,
  intro,
  summary,
  sections,
}: {
  title: string;
  /** Shown as "Last updated", e.g. "2 December 2026". */
  updated: string;
  intro: ReactNode;
  summary?: ReactNode;
  sections: LegalSection[];
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-8 sm:pt-16">
      <p className="text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
        Legal
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
        {title}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated {updated}</p>
      <div className="mt-6 space-y-4 text-base leading-7">{intro}</div>

      {summary && (
        <aside
          aria-label="Summary"
          className="mt-8 rounded-xl border bg-card p-5 text-sm leading-6 shadow-sm sm:p-6"
        >
          <h2 className="text-base font-semibold">In short</h2>
          <div className="mt-3 space-y-3">{summary}</div>
        </aside>
      )}

      <nav aria-label="Sections" className="mt-8">
        <h2 className="text-sm font-semibold">Contents</h2>
        <ol className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
          {sections.map((section, index) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                className="text-primary underline-offset-4 hover:underline"
              >
                {index + 1}. {section.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-10 flex flex-col gap-10">
        {sections.map((section, index) => (
          <section key={section.id} id={section.id} className="scroll-mt-24">
            <h2 className="text-xl font-semibold tracking-tight">
              {index + 1}. {section.title}
            </h2>
            <div className="mt-3 space-y-4 text-base leading-7 text-foreground/90">
              {section.body}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

/** A bulleted list inside a legal section. */
export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-2 pl-6 marker:text-muted-foreground">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

/** A numbered list of steps inside a legal section. */
export function LegalSteps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="list-decimal space-y-2 pl-6 marker:text-muted-foreground">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ol>
  );
}

/**
 * A table of rows and columns. On a phone each row becomes a card, so no column (such as where a
 * provider is) sits out of sight; only one of the two is displayed at a time.
 */
export function LegalTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <>
      <ul className="flex flex-col gap-3 sm:hidden">
        {rows.map((row, index) => (
          <li key={index} className="rounded-lg border p-3 text-sm leading-6">
            <dl className="flex flex-col gap-1">
              {row.map((cell, cellIndex) => (
                <div key={cellIndex}>
                  <dt className="text-xs font-medium text-muted-foreground">{head[cellIndex]}</dt>
                  <dd className={cellIndex === 0 ? 'font-medium' : undefined}>{cell}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <LegalWideTable head={head} rows={rows} />
    </>
  );
}

function LegalWideTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="hidden overflow-x-auto rounded-lg border sm:block">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/50">
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col" className="px-3 py-2 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y align-top">
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="px-3 py-2 leading-6">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
