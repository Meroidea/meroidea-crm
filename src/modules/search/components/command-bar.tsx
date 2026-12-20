'use client';

import {
  ArrowRight,
  Briefcase,
  Building2,
  FolderKanban,
  IdCard,
  ListTodo,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Target,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';

import {
  NAVIGATION,
  SETTINGS_NAV_ITEM,
  navFeatureOn,
  navItemTitle,
} from '@/components/layout/navigation';
import { settingsSectionsFor } from '@/modules/settings/sections';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { PermissionKey } from '@/lib/permissions/catalog';
import type { Labels } from '@/lib/tenant/labels';
import { cn } from '@/lib/utils';
import { TaskDraftForm } from '@/modules/tasks/components/task-draft-form';

import { commandSearchAction } from '../actions';
import type { SearchGroup, SearchGroupKey } from '../types';

/** Opens the command bar from anywhere: ⌘K on a Mac, Ctrl+K elsewhere. */
const SHORTCUT = 'k';
/** Wait this long after the last key before searching, so typing a word is one request. */
const DEBOUNCE_MS = 180;
const MIN_QUERY = 2;

/** Asks MeroAI from outside its panel; the panel listens for it (ADR-115). */
export const MEROAI_ASK_EVENT = 'meroai:ask';

const GROUP_ICONS: Record<SearchGroupKey, LucideIcon> = {
  contacts: Users,
  organizations: Building2,
  opportunities: Target,
  projects: FolderKanban,
  tasks: ListTodo,
  staff: IdCard,
};

type Item = {
  id: string;
  section: string;
  label: string;
  hint?: string | null;
  /** More words it is found by, never shown. */
  keywords?: string;
  icon: LucideIcon;
  run: () => void;
};

const noSubscribe = () => () => undefined;
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Every word typed appears somewhere in the text: "new opp" finds "New opportunity". */
function matchesWords(text: string, query: string): boolean {
  const haystack = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/**
 * The command bar (ADR-115): one keyboard-first box to find a record, start a new one, go to a
 * page or ask MeroAI. Records are searched on the server through each module's own scoped query;
 * pages and quick actions are filtered here by the same permissions and features as the sidebar,
 * and every page they lead to checks again.
 */
export function CommandBar({
  labels,
  permissions,
  features,
  isAdmin,
  currentUserId,
  meroAI,
}: {
  labels: Labels;
  permissions: string[];
  features: string[];
  /** The business's Admin: the only one offered the audit log (ADR-119). */
  isAdmin: boolean;
  currentUserId: string;
  /** MeroAI's panel is on the page, so a question can be handed to it. */
  meroAI: boolean;
}) {
  const router = useRouter();
  const mac = useSyncExternalStore(noSubscribe, isMac, () => false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [mode, setMode] = useState<'list' | 'task'>('list');
  // The title a new task starts with: the words typed, when "New task" was offered for them.
  const [taskTitle, setTaskTitle] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const granted = useMemo(() => new Set(permissions), [permissions]);
  const can = (permission: PermissionKey) => granted.has(permission);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== SHORTCUT || !(event.metaKey || event.ctrlKey)) return;
      if (event.altKey || event.shiftKey) return;
      event.preventDefault();
      setOpen((current) => !current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reset = () => {
    setQuery('');
    setGroups([]);
    setSearching(false);
    setSearchError(null);
    setActive(0);
    setMode('list');
    setTaskTitle('');
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) reset();
  };

  const trimmed = query.trim();
  useEffect(() => {
    if (trimmed.length < MIN_QUERY) return;
    // An answer to an older query is dropped: the words have changed since.
    let stale = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const result = await commandSearchAction({ q: trimmed.slice(0, 100) });
      if (stale) return;
      setSearching(false);
      if (result.ok) {
        setGroups(result.data);
        setSearchError(null);
      } else {
        setGroups([]);
        setSearchError(result.error.message);
      }
    }, DEBOUNCE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [trimmed]);

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  const quickActions: Item[] = [
    can('tasks.manage') && {
      id: 'new-task',
      section: 'Create',
      label: 'New task',
      icon: ListTodo,
      run: () => {
        setTaskTitle('');
        setMode('task');
      },
    },
    can('contacts.create') && {
      id: 'new-contact',
      section: 'Create',
      label: `New ${labels.contact.singular.toLowerCase()}`,
      icon: Users,
      run: () => go('/contacts/new'),
    },
    can('opportunities.create') && {
      id: 'new-opportunity',
      section: 'Create',
      label: `New ${labels.opportunity.singular.toLowerCase()}`,
      icon: Target,
      run: () => go('/opportunities/new'),
    },
    can('organizations.manage') && {
      id: 'new-organization',
      section: 'Create',
      label: `New ${labels.organization.singular.toLowerCase()}`,
      icon: Building2,
      run: () => go('/organizations/new'),
    },
    can('invoices.manage') && {
      id: 'new-invoice',
      section: 'Create',
      label: 'New invoice',
      icon: Briefcase,
      run: () => go('/invoices/new'),
    },
    can('purchasing.manage') && {
      id: 'new-order',
      section: 'Create',
      label: 'New purchase order',
      icon: Briefcase,
      run: () => go('/orders/new'),
    },
  ].filter((item): item is Item => Boolean(item));

  const pages: Item[] = NAVIGATION.flatMap((group) =>
    group.items
      .filter(
        (item) =>
          item.available &&
          (!item.permission || granted.has(item.permission)) &&
          navFeatureOn(item, features),
      )
      .map((item) => ({
        id: `page:${item.href}`,
        section: 'Go to',
        label: navItemTitle(item, labels),
        hint: group.title,
        icon: item.icon,
        run: () => go(item.href),
      })),
  );
  // Settings itself, for everyone, then each settings page this person may open, found by its
  // name or what it is for (ADR-119).
  const settingsPages: Item[] = [
    {
      id: `page:${SETTINGS_NAV_ITEM.href}`,
      section: 'Go to',
      label: navItemTitle(SETTINGS_NAV_ITEM, labels),
      icon: SETTINGS_NAV_ITEM.icon,
      run: () => go(SETTINGS_NAV_ITEM.href),
    },
    ...settingsSectionsFor({ permissions: granted, features, isAdmin }).map((section) => ({
      id: `settings:${section.key}`,
      section: 'Go to',
      label: section.title,
      hint: 'Settings',
      keywords: `${section.description} ${section.keywords ?? ''}`,
      icon: section.icon,
      run: () => go(section.href),
    })),
  ];

  const askMeroAI: Item | null =
    meroAI && trimmed
      ? {
          id: 'ask-meroai',
          section: 'MeroAI',
          label: `Ask MeroAI: “${trimmed.slice(0, 80)}${trimmed.length > 80 ? '…' : ''}”`,
          icon: Sparkles,
          run: () => {
            onOpenChange(false);
            window.dispatchEvent(
              new CustomEvent(MEROAI_ASK_EVENT, { detail: { prompt: trimmed.slice(0, 2000) } }),
            );
          },
        }
      : null;

  const records: Item[] =
    trimmed.length >= MIN_QUERY
      ? groups.flatMap((group) =>
          group.hits.map((hit) => ({
            id: `${group.key}:${hit.id}`,
            section: group.title,
            label: hit.label,
            hint: hit.hint,
            icon: GROUP_ICONS[group.key],
            run: () => go(hit.href),
          })),
        )
      : [];

  // Words that are not a command can become a task's title in one step.
  const titledTask: Item | null =
    can('tasks.manage') && trimmed && !matchesWords('New task', trimmed)
      ? {
          id: 'new-task-titled',
          section: 'Create',
          label: `New task: “${trimmed.slice(0, 80)}${trimmed.length > 80 ? '…' : ''}”`,
          icon: ListTodo,
          run: () => {
            setTaskTitle(trimmed.slice(0, 200));
            setMode('task');
          },
        }
      : null;

  const items: Item[] = trimmed
    ? [
        ...quickActions.filter((item) => matchesWords(item.label, trimmed)),
        ...records,
        ...[...pages, ...settingsPages]
          .filter((item) =>
            matchesWords(`${item.label} ${item.hint ?? ''} ${item.keywords ?? ''}`, trimmed),
          )
          .slice(0, 6),
        ...(titledTask ? [titledTask] : []),
        ...(askMeroAI ? [askMeroAI] : []),
      ]
    : [...quickActions, ...pages.slice(0, 8)];

  const current = Math.min(active, Math.max(items.length - 1, 0));

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${current}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(items.length ? (current + 1) % items.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(items.length ? (current - 1 + items.length) % items.length : 0);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      items[current]?.run();
    }
  };

  const listboxId = 'command-bar-results';

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-8 gap-2 text-muted-foreground md:w-56 md:justify-start"
        aria-label="Search and commands"
        aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}
      >
        <Search aria-hidden />
        <span className="hidden md:inline">Search…</span>
        <kbd className="ml-auto hidden rounded border px-1 text-[10px] md:inline">
          {mac ? '⌘K' : 'Ctrl K'}
        </kbd>
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="top-[12svh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0"
        >
          <DialogTitle className="sr-only">Search and commands</DialogTitle>
          <DialogDescription className="sr-only">
            Find a record, create something new, go to a page or ask MeroAI. Use the arrow keys to
            choose and Enter to open.
          </DialogDescription>
          {mode === 'task' ? (
            <div className="flex flex-col gap-3 p-4">
              <p className="font-medium">New task</p>
              <TaskDraftForm
                draft={{ title: taskTitle, dueDate: null }}
                currentUserId={currentUserId}
                autoFocus
                onSaved={() => {
                  router.refresh();
                  setTimeout(() => onOpenChange(false), 900);
                }}
                onCancel={() => setMode('list')}
              />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 border-b px-3">
                <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <input
                  autoFocus
                  role="combobox"
                  aria-expanded
                  aria-controls={listboxId}
                  aria-activedescendant={items[current] ? `command-${current}` : undefined}
                  aria-autocomplete="list"
                  aria-label="Search records, pages and commands"
                  placeholder={`Search ${labels.contact.plural.toLowerCase()}, ${labels.opportunity.plural.toLowerCase()}, tasks…`}
                  value={query}
                  maxLength={100}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                    if (event.target.value.trim().length < MIN_QUERY) {
                      setGroups([]);
                      setSearching(false);
                    }
                  }}
                  onKeyDown={onKeyDown}
                  className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
                {searching && (
                  <Loader2 aria-hidden className="size-4 animate-spin text-muted-foreground" />
                )}
              </div>
              <div
                ref={listRef}
                id={listboxId}
                role="listbox"
                aria-label="Results"
                className="max-h-[min(60svh,26rem)] overflow-y-auto p-1.5"
              >
                {items.map((item, index) => {
                  const heading =
                    index === 0 || items[index - 1]?.section !== item.section ? item.section : null;
                  const Icon = item.icon;
                  return (
                    <div key={item.id}>
                      {heading && (
                        <p
                          role="presentation"
                          className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                        >
                          {heading}
                        </p>
                      )}
                      <div
                        id={`command-${index}`}
                        role="option"
                        aria-selected={index === current}
                        data-index={index}
                        onMouseMove={() => setActive(index)}
                        onClick={() => item.run()}
                        className={cn(
                          'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm',
                          index === current && 'bg-accent text-accent-foreground',
                        )}
                      >
                        {item.section === 'Create' ? (
                          <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0 truncate" data-sensitive>
                          {item.label}
                        </span>
                        {item.hint && (
                          <span
                            className="ml-auto min-w-0 shrink truncate text-xs text-muted-foreground"
                            data-sensitive
                          >
                            {item.hint}
                          </span>
                        )}
                        {index === current && !item.hint && (
                          <ArrowRight
                            aria-hidden
                            className="ml-auto size-3.5 text-muted-foreground"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
                {trimmed.length >= MIN_QUERY &&
                  !searching &&
                  !searchError &&
                  records.length === 0 && (
                    <p className="px-2 py-3 text-sm text-muted-foreground" role="status">
                      No records match “{trimmed}”.
                    </p>
                  )}
                {searchError && (
                  <p role="alert" className="px-2 py-3 text-sm text-destructive-text">
                    {searchError}
                  </p>
                )}
              </div>
              <p className="hidden border-t px-3 py-2 text-xs text-muted-foreground sm:block">
                ↑ ↓ to choose · Enter to open · Esc to close
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
