import type { ReactNode } from 'react';

/** The shared layout of the privacy policy and the terms: one readable column of plain text. */
export function LegalPage({
  title,
  updated,
  intro,
  children,
}: {
  title: string;
  updated: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-2xl px-4 pt-12 pb-20 sm:px-8 sm:pt-16 sm:pb-28">
      <h1 className="text-3xl font-semibold tracking-tight text-primary sm:text-4xl">{title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">Last updated {updated}</p>
      <p className="mt-6 text-lg text-foreground/85">{intro}</p>
      <div className="mt-10 flex flex-col gap-9">{children}</div>
    </main>
  );
}

/** `id` gives a section an address of its own, for pages that must link straight to it. */
export function LegalSection({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="text-xl font-semibold tracking-tight text-primary">{title}</h2>
      <div className="mt-3 flex flex-col gap-3 leading-relaxed text-foreground/85 [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}
