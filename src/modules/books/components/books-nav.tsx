import Link from 'next/link';

import { cn } from '@/lib/utils';

const TABS = [
  { href: '/books', label: 'Overview' },
  { href: '/books/entries', label: 'Transactions' },
  { href: '/books/bills', label: 'Bills' },
  { href: '/books/bas', label: 'BAS' },
  { href: '/books/accounts', label: 'Chart of accounts' },
  { href: '/books/tpar', label: 'TPAR' },
  { href: '/books/fbt', label: 'FBT' },
] as const;

/** The books' own sections; the current one is marked for screen readers too. */
export function BooksNav({ current }: { current: (typeof TABS)[number]['href'] }) {
  return (
    <nav aria-label="Books" className="no-print -mx-1 flex gap-1.5 overflow-x-auto px-1 pt-1 pb-3">
      {TABS.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={current === tab.href ? 'page' : undefined}
          className={cn(
            'choice-chip shrink-0 px-3 py-1 text-sm text-muted-foreground hover:text-foreground',
            current === tab.href && 'font-medium text-foreground',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
