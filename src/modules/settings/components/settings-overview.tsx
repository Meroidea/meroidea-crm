'use client';

import { ChevronRight, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Input } from '@/components/ui/input';

import { settingsSection } from '../sections';
import type { SettingsMenuGroup } from './settings-frame';

/** The settings this person may change, grouped, with a box to find one by name (ADR-119). */
export function SettingsOverview({ groups }: { groups: SettingsMenuGroup[] }) {
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const shown = useMemo(
    () =>
      groups
        .map((group) => ({
          ...group,
          sections: group.sections.filter((section) => {
            if (words.length === 0) return true;
            const text = [
              section.title,
              section.description,
              group.title,
              settingsSection(section.key).keywords ?? '',
            ]
              .join(' ')
              .toLowerCase();
            return words.every((word) => text.includes(word));
          }),
        }))
        .filter((group) => group.sections.length > 0),
    [groups, words],
  );
  const total = groups.reduce((sum, group) => sum + group.sections.length, 0);

  return (
    <div className="flex flex-col gap-6">
      {total > 6 && (
        <div className="relative max-w-md">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a setting, e.g. logo, password, leads"
            aria-label="Find a setting"
            className="pl-9"
          />
        </div>
      )}
      {shown.length === 0 && (
        <p className="text-sm text-muted-foreground" role="status">
          No setting matches “{query.trim()}”.
        </p>
      )}
      {shown.map((group) => (
        <section key={group.key} aria-labelledby={`settings-${group.key}`}>
          <h2
            id={`settings-${group.key}`}
            className="mb-2 text-sm font-semibold text-muted-foreground"
          >
            {group.title}
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {group.sections.map((section) => {
              const Icon = settingsSection(section.key).icon;
              return (
                <li key={section.key}>
                  <Link
                    href={section.href}
                    className="group flex h-full items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:border-primary/50 hover:bg-accent/40"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Icon aria-hidden className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{section.title}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {section.description}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden
                      className="mt-2 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
