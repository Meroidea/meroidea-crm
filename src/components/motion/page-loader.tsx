import type { CSSProperties, ReactNode } from 'react';

import { MeroideaMark } from '@/components/brand/meroidea-logo';
import { cn } from '@/lib/utils';

/** One soft shape. `step` staggers its arrival, so the page seems to lay itself out. */
function Block({ step, className }: { step: number; className?: string }) {
  return (
    <div
      className={cn('page-loader-block rounded-md bg-primary/8', className)}
      style={{ '--step': step } as CSSProperties}
    />
  );
}

/** A list page: title and button, three figures, then rows. */
function WorkspaceShapes() {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-6">
        <Block step={0} className="h-8 w-48 max-w-[55%]" />
        <Block step={1} className="h-9 w-28" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Block step={1} className="h-24 rounded-xl" />
        <Block step={2} className="hidden h-24 rounded-xl sm:block" />
        <Block step={3} className="hidden h-24 rounded-xl sm:block" />
      </div>
      <div className="flex flex-col gap-3">
        {[3, 4, 5, 6, 7, 8].map((step) => (
          <div key={step} className="flex items-center gap-4">
            <Block step={step} className="size-10 shrink-0 rounded-full" />
            <Block step={step} className="h-12 flex-1 rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The whole workspace, menu included: what comes after signing in. */
function DashboardShapes() {
  return (
    <div className="flex h-full gap-6">
      <div className="hidden w-52 shrink-0 flex-col gap-4 border-r pr-6 md:flex">
        <Block step={0} className="mb-2 h-8" />
        {[1, 2, 3, 4, 5, 6, 7, 8].map((step) => (
          <Block key={step} step={step} className="h-5 w-4/5" />
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <WorkspaceShapes />
      </div>
    </div>
  );
}

/** A page of the website: a centred headline, two lines and a wide picture. */
function WebsiteShapes() {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col items-center gap-5 pt-10">
      <Block step={0} className="h-12 w-3/4 rounded-xl" />
      <Block step={1} className="h-12 w-1/2 rounded-xl" />
      <Block step={2} className="mt-3 h-4 w-3/5" />
      <Block step={3} className="h-4 w-2/5" />
      <Block step={4} className="mt-8 h-72 w-full rounded-2xl" />
    </div>
  );
}

const SHAPES = {
  workspace: WorkspaceShapes,
  dashboard: DashboardShapes,
  website: WebsiteShapes,
};

/**
 * What people see while the next page is on its way, if it takes longer than a blink (ADR-129): the
 * page fades to a skeleton, the logo folds open and closed above it, and one band of light crosses
 * both in time with the ribbons. NavigationProgress knows when a page is coming; globals.css shows
 * this while its bar is loading, so there is no second timer to keep in step.
 *
 * Put it first inside a `relative` parent: it covers that parent and fades out what follows it.
 * `dashboard` covers the window instead. `children` is a business's own mark, shown in place of
 * Meroidea's ribbons. Not for pages a business's customers see. Hidden from screen readers:
 * Next.js announces the new page when it arrives.
 */
export function PageLoader({
  shape,
  children,
}: {
  shape: keyof typeof SHAPES;
  children?: ReactNode;
}) {
  const Shapes = SHAPES[shape];
  const wholeWindow = shape === 'dashboard';
  return (
    <div
      aria-hidden
      data-slot="page-loader"
      className={cn(
        'page-loader print:hidden',
        wholeWindow ? 'fixed inset-0 z-50 bg-background' : 'absolute inset-0 z-[9]',
      )}
    >
      {/* Stays in view however far the page was scrolled. */}
      <div
        className={cn(
          'sticky max-h-full overflow-hidden p-4 md:p-6',
          wholeWindow ? 'top-0 h-svh' : 'top-14 h-[calc(100svh-3.5rem)]',
        )}
      >
        <Shapes />
        <div className="page-loader-light absolute inset-y-0 left-0 w-1/2" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="page-loader-logo flex rounded-3xl border bg-card px-9 py-7 shadow-xl">
            {children ? (
              <span className="page-loader-brand flex">{children}</span>
            ) : (
              <MeroideaMark height={52} motion="loading" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
