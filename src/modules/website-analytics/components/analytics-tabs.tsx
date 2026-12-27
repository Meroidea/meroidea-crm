'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/platform/analytics', label: 'Website' },
  { href: '/platform/analytics/businesses', label: 'Businesses' },
] as const;

/** The two halves of the console's analytics: who finds Meroidea, and who uses it (ADR-149). */
export function AnalyticsTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Analytics" className="flex gap-5 border-b">
      {TABS.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={pathname === tab.href ? 'page' : undefined}
          className="-mb-px border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
