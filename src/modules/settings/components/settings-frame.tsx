'use client';

import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { settingsSection, type SettingsGroupKey } from '../sections';

export type SettingsMenuGroup = {
  key: SettingsGroupKey;
  title: string;
  sections: { key: string; href: string; title: string; description: string }[];
};

/**
 * Settings' own frame (ADR-119). The overview is its own menu; every other page has the menu
 * beside it on wider screens and a way back to the overview on a phone.
 */
export function SettingsFrame({
  groups,
  children,
}: {
  groups: SettingsMenuGroup[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  if (pathname === '/settings') {
    return <div className="flex w-full max-w-6xl flex-col gap-5">{children}</div>;
  }

  const current = groups
    .flatMap((group) => group.sections)
    .filter((section) => pathname === section.href || pathname.startsWith(`${section.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  return (
    <div className="grid w-full max-w-6xl gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
      <div className="md:hidden">
        <Link
          href="/settings"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft aria-hidden className="size-4" /> All settings
        </Link>
      </div>
      <nav aria-label="Settings" className="hidden md:block">
        <Link
          href="/settings"
          className="mb-3 block px-3 text-sm font-semibold text-foreground hover:underline"
        >
          Settings
        </Link>
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <div key={group.key}>
              <p className="mb-1 px-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {group.title}
              </p>
              <ul className="flex flex-col gap-0.5">
                {group.sections.map((section) => {
                  const Icon = settingsSection(section.key).icon;
                  const active = section.href === current;
                  return (
                    <li key={section.key}>
                      <Link
                        href={section.href}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'flex items-start gap-2 rounded-lg px-3 py-1.5 text-sm leading-snug transition-colors',
                          active
                            ? 'bg-accent font-medium text-accent-foreground'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
                        <span className="min-w-0">{section.title}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </div>
  );
}
