import Link from 'next/link';

import { cn } from '@/lib/utils';

/** The parts of one settings page, as a row of tabs that stays one tap away on a phone. */
export function SectionTabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: { href: string; label: string; key: string }[];
  current: string;
}) {
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto pb-1">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={current === tab.key ? 'page' : undefined}
          className={cn(
            'shrink-0 rounded-full border px-3 py-1 text-sm text-muted-foreground hover:text-foreground',
            current === tab.key && 'border-primary bg-primary/5 font-medium text-foreground',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
