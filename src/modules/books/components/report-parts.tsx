import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { PrintButton } from '@/components/data/print-button';

/** A plain GET form, so a report's dates live in its address and can be bookmarked or shared. */
export function DateRangeForm({
  from,
  to,
  single = false,
  compare,
  children,
}: {
  from?: string;
  to: string;
  single?: boolean;
  compare?: 'none' | 'previous';
  children?: ReactNode;
}) {
  return (
    <form
      method="get"
      className="no-print flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4"
    >
      {!single && (
        <label className="flex flex-col gap-1 text-sm">
          From
          <Input type="date" name="from" defaultValue={from} className="w-auto" />
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm">
        {single ? 'As at' : 'To'}
        <Input type="date" name="to" defaultValue={to} className="w-auto" />
      </label>
      {compare !== undefined && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="compare"
            value="previous"
            defaultChecked={compare === 'previous'}
            className="size-4"
          />
          Compare with the period before
        </label>
      )}
      {children}
      <Button type="submit" size="sm">
        Show
      </Button>
    </form>
  );
}

export function PayrollNote({ show }: { show: boolean }) {
  return show ? (
    <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
      Wages, tax withheld and super are left out: you do not have permission to see pay. Every entry
      left out balances, so the report still adds up.
    </p>
  ) : null;
}

/** The heading every report shares: where it sits, what it covers, and print and export. */
export function ReportHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <>
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/books" className="underline-offset-4 hover:underline">
          Books
        </Link>{' '}
        / {title}
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <div className="no-print flex gap-2">
          <PrintButton />
          {actions}
        </div>
      </div>
    </>
  );
}

/** A note under a report: how it was worked out, in plain words. */
export function ReportNote({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}
