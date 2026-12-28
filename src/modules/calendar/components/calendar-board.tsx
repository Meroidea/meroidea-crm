'use client';

import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MessageNotice } from '@/components/ui/notice';
import { addDaysToDate } from '@/lib/dates';
import { succeeded, type NoticeMessage } from '@/lib/notice-message';
import { cn } from '@/lib/utils';
import type { ShareOptions } from '@/modules/calendar/entries-query';
import {
  CALENDAR_GROUPS,
  type CalendarEntry,
  type CalendarGroup,
  type CalendarItem,
} from '@/modules/calendar/types';

import { GroupDot, groupColour, timeOnDay } from './calendar-item';
import { EntryForm } from './entry-form';
import { ItemDetails } from './item-details';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** As many as fit in a day of the grid; the rest are behind "2 more". */
const SHOWN_PER_DAY = 3;

const longDay = (date: string) =>
  new Intl.DateTimeFormat('en-AU', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${date}T00:00:00Z`));

export type CalendarBoardProps = {
  view: 'month' | 'list';
  /** "2026-12", and its name. */
  month: string;
  monthLabel: string;
  previousMonth: string;
  nextMonth: string;
  /** Whole weeks, Monday first, that cover the month. */
  days: string[];
  today: string;
  /** The day a link opened, if any. */
  openDay: string | null;
  items: CalendarItem[];
  entries: CalendarEntry[];
  /** On a support visit, where dates can be looked at but not added. */
  isVisiting: boolean;
  canCreate: boolean;
  canManage: boolean;
  share: ShareOptions;
};

function DayList({
  day,
  items,
  onOpen,
}: {
  day: string;
  items: CalendarItem[];
  onOpen: (item: CalendarItem) => void;
}) {
  return (
    <ul className="flex flex-col divide-y">
      {items.map((item) => (
        <li key={item.key}>
          <button
            type="button"
            onClick={() => onOpen(item)}
            className="flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left hover:bg-muted"
          >
            <GroupDot group={item.group} className="mt-1.5" />
            <span className="min-w-0 flex-1">
              <span
                data-sensitive={item.group === 'birthday' || item.group === 'leave' || undefined}
                className="block text-sm font-medium"
              >
                {item.title}
              </span>
              <span className="block text-xs text-muted-foreground">
                {timeOnDay(item, day)}, {CALENDAR_GROUPS.find((g) => g.key === item.group)?.label}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function CalendarBoard(props: CalendarBoardProps) {
  const { view, month, days, today, items, entries, canCreate } = props;
  const router = useRouter();
  const [hidden, setHidden] = useState<ReadonlySet<CalendarGroup>>(new Set());
  const [pickedDay, setPickedDay] = useState<string | null>(props.openDay);
  const [dayOpen, setDayOpen] = useState<string | null>(null);
  const [opened, setOpened] = useState<CalendarItem | null>(null);
  const [form, setForm] = useState<{ entry: CalendarEntry | null; day: string } | null>(null);
  const [message, setMessage] = useState<NoticeMessage | null>(null);

  const inMonth = (day: string) => day.startsWith(month);
  const firstDay = `${month}-01`;
  const selected = pickedDay && inMonth(pickedDay) ? pickedDay : inMonth(today) ? today : firstDay;

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>(days.map((day) => [day, []]));
    for (const item of items) {
      if (hidden.has(item.group)) continue;
      for (let day = item.startsOn; day <= item.endsOn; day = addDaysToDate(day, 1)) {
        map.get(day)?.push(item);
      }
    }
    // Days a longer date runs through list it first, as all-day things are.
    for (const [day, list] of map) {
      const start = (item: CalendarItem) =>
        item.time && item.startsOn === day ? item.time.start : '';
      list.sort((a, b) => start(a).localeCompare(start(b)) || a.title.localeCompare(b.title));
    }
    return map;
  }, [days, items, hidden]);
  const on = (day: string) => byDay.get(day) ?? [];

  const groups = CALENDAR_GROUPS.filter((group) => items.some((item) => item.group === group.key));
  const monthDays = days.filter(inMonth);
  const link = (change: { month?: string; view?: string }) =>
    `/calendar?month=${change.month ?? month}&view=${change.view ?? view}`;
  const openItem = (item: CalendarItem) => {
    setDayOpen(null);
    setOpened(item);
  };
  const add = (day: string) => {
    setDayOpen(null);
    setMessage(null);
    setForm({ entry: null, day });
  };
  const openedEntry = opened?.entryId
    ? (entries.find((entry) => entry.id === opened.entryId) ?? null)
    : null;

  const heading = (day: string) => (day === today ? `Today, ${longDay(day)}` : longDay(day));

  return (
    <div className="flex flex-col gap-4">
      <MessageNotice message={message} onDismiss={() => setMessage(null)} />
      {props.isVisiting && (
        <p className="text-sm text-muted-foreground">
          You are on a support visit, so you can look but not add. People in the business add to the
          calendar from their own login.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="icon">
            <Link href={link({ month: props.previousMonth })} aria-label="Previous month">
              <ChevronLeft aria-hidden />
            </Link>
          </Button>
          <Button asChild variant="outline" size="icon">
            <Link href={link({ month: props.nextMonth })} aria-label="Next month">
              <ChevronRight aria-hidden />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={link({ month: today.slice(0, 7) })} onClick={() => setPickedDay(today)}>
              Today
            </Link>
          </Button>
          <h2 className="ml-1 text-lg font-semibold tracking-tight">{props.monthLabel}</h2>
        </div>
        <div className="flex items-center gap-2">
          <nav aria-label="Calendar view" className="flex rounded-lg border bg-card p-0.5">
            {(['month', 'list'] as const).map((key) => (
              <Link
                key={key}
                href={link({ view: key })}
                aria-current={view === key ? 'page' : undefined}
                className={cn(
                  'rounded-md px-3 py-1 text-sm text-muted-foreground hover:text-foreground',
                  view === key && 'bg-accent font-medium text-accent-foreground',
                )}
              >
                {key === 'month' ? 'Month' : 'List'}
              </Link>
            ))}
          </nav>
          {canCreate && (
            <Button onClick={() => add(selected)}>
              <Plus aria-hidden /> Add a date
            </Button>
          )}
        </div>
      </div>

      {groups.length > 1 && (
        <div role="group" aria-label="Show on the calendar" className="flex flex-wrap gap-1.5">
          {groups.map((group) => {
            const shown = !hidden.has(group.key);
            return (
              <button
                key={group.key}
                type="button"
                aria-pressed={shown}
                onClick={() => {
                  const next = new Set(hidden);
                  if (shown) next.add(group.key);
                  else next.delete(group.key);
                  setHidden(next);
                }}
                className={cn(
                  'choice-chip gap-2 px-2.5 py-1 text-sm',
                  !shown && 'text-muted-foreground line-through',
                )}
              >
                <GroupDot group={group.key} className={cn(!shown && 'opacity-40')} />
                {group.label}
              </button>
            );
          })}
        </div>
      )}

      {view === 'month' ? (
        <>
          <div className="overflow-hidden rounded-xl border bg-card">
            <div className="grid grid-cols-7 border-b">
              {WEEKDAYS.map((name) => (
                <div
                  key={name}
                  className="py-2 text-center text-xs font-medium text-muted-foreground"
                >
                  {name}
                </div>
              ))}
            </div>
            {/* Phones: a small month to pick a day from, with the day's dates listed below. */}
            <div className="grid grid-cols-7 md:hidden">
              {days.map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() =>
                    inMonth(day)
                      ? setPickedDay(day)
                      : (setPickedDay(day), router.push(link({ month: day.slice(0, 7) })))
                  }
                  aria-pressed={day === selected}
                  aria-label={`${heading(day)}, ${on(day).length === 1 ? '1 date' : `${on(day).length} dates`}`}
                  className={cn(
                    'flex h-12 flex-col items-center justify-center gap-1 text-sm tabular-nums',
                    !inMonth(day) && 'text-muted-foreground/70',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full',
                      day === today && 'font-semibold text-primary',
                      day === selected && 'bg-primary font-semibold text-primary-foreground',
                    )}
                  >
                    {Number(day.slice(8))}
                  </span>
                  <span className="flex h-1.5 gap-0.5">
                    {[...new Set(on(day).map((item) => item.group))]
                      .slice(0, SHOWN_PER_DAY)
                      .map((group) => (
                        <GroupDot key={group} group={group} className="size-1.5" />
                      ))}
                  </span>
                </button>
              ))}
            </div>
            <div className="hidden grid-cols-7 md:grid">
              {days.map((day, index) => {
                const list = on(day);
                const shown = list.length > SHOWN_PER_DAY ? list.slice(0, SHOWN_PER_DAY - 1) : list;
                return (
                  <div
                    key={day}
                    data-day={day}
                    // A shortcut for the mouse: the day's plus button does the same from the keyboard.
                    onClick={(event) => {
                      if (canCreate && !(event.target as Element).closest('button')) add(day);
                    }}
                    className={cn(
                      canCreate && 'cursor-pointer hover:bg-accent/40',
                      'group/day flex min-h-28 min-w-0 flex-col gap-1 border-b p-1.5',
                      index % 7 !== 6 && 'border-r',
                      index >= days.length - 7 && 'border-b-0',
                      !inMonth(day) && 'bg-muted/40',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={cn(
                          'flex size-6 items-center justify-center rounded-full text-xs tabular-nums',
                          !inMonth(day) && 'text-muted-foreground',
                          day === today && 'bg-primary font-semibold text-primary-foreground',
                        )}
                      >
                        <span className="sr-only">{heading(day)}</span>
                        <span aria-hidden>{Number(day.slice(8))}</span>
                      </span>
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => add(day)}
                          aria-label={`Add a date on ${longDay(day)}`}
                          className="flex size-6 items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover/day:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100"
                        >
                          <Plus aria-hidden className="size-3.5" />
                        </button>
                      )}
                    </div>
                    {shown.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => openItem(item)}
                        title={item.title}
                        className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-xs text-foreground hover:brightness-95"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${groupColour(item.group)} 16%, var(--card))`,
                        }}
                      >
                        <GroupDot group={item.group} />
                        <span
                          data-sensitive={
                            item.group === 'birthday' || item.group === 'leave' || undefined
                          }
                          className="min-w-0 flex-1 truncate"
                        >
                          {item.time && item.startsOn === day && (
                            <span className="tabular-nums">{item.time.start} </span>
                          )}
                          {item.title}
                        </span>
                      </button>
                    ))}
                    {list.length > shown.length && (
                      <button
                        type="button"
                        onClick={() => setDayOpen(day)}
                        aria-label={`${list.length - shown.length} more on ${longDay(day)}`}
                        className="rounded-md px-1.5 py-0.5 text-left text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {list.length - shown.length} more
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <section aria-label="Chosen day" className="rounded-xl border bg-card p-3 md:hidden">
            <h3 className="px-2 pb-1 text-sm font-medium">{heading(selected)}</h3>
            {on(selected).length === 0 ? (
              <p className="px-2 py-2 text-sm text-muted-foreground">Nothing on this day yet.</p>
            ) : (
              <DayList day={selected} items={on(selected)} onOpen={openItem} />
            )}
            {canCreate && (
              <Button variant="outline" className="mt-2 w-full" onClick={() => add(selected)}>
                <Plus aria-hidden /> Add to this day
              </Button>
            )}
          </section>
        </>
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {monthDays.every((day) => on(day).length === 0) && (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              Nothing on the calendar this month.
            </p>
          )}
          {monthDays
            .filter((day) => on(day).length > 0)
            .map((day) => (
              <section
                key={day}
                aria-label={longDay(day)}
                className="grid gap-1 p-3 sm:grid-cols-[13rem_1fr] sm:gap-4"
              >
                <h3
                  className={cn('px-2 pt-2.5 text-sm font-medium', day === today && 'text-primary')}
                >
                  {heading(day)}
                </h3>
                <DayList day={day} items={on(day)} onOpen={openItem} />
              </section>
            ))}
        </div>
      )}

      {dayOpen && (
        <Dialog open onOpenChange={(open) => !open && setDayOpen(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{longDay(dayOpen)}</DialogTitle>
              <DialogDescription>{on(dayOpen).length} dates</DialogDescription>
            </DialogHeader>
            <DayList day={dayOpen} items={on(dayOpen)} onOpen={openItem} />
          </DialogContent>
        </Dialog>
      )}
      {opened && (
        <ItemDetails
          item={opened}
          entry={openedEntry}
          onClose={() => setOpened(null)}
          onEdit={(entry) => {
            setOpened(null);
            setMessage(null);
            setForm({ entry, day: entry.startsOn });
          }}
          onDeleted={(title) => {
            setOpened(null);
            setMessage(succeeded(`${title} was removed from the calendar.`));
          }}
        />
      )}
      {form && (
        <EntryForm
          entry={form.entry}
          day={form.day}
          share={props.share}
          canManage={props.canManage}
          onClose={() => setForm(null)}
          onSaved={(startsOn) => {
            const added = !form.entry;
            setForm(null);
            setMessage(succeeded(added ? 'Added to the calendar.' : 'The date was changed.'));
            // Show the month it landed in, so it is never saved out of sight.
            if (added && !startsOn.startsWith(month)) {
              setPickedDay(startsOn);
              router.push(link({ month: startsOn.slice(0, 7) }));
            } else if (added) {
              setPickedDay(startsOn);
            }
          }}
        />
      )}
    </div>
  );
}
