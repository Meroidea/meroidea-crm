import { Calendar } from 'lucide-react';
import Link from 'next/link';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { CalendarItem } from '@/modules/calendar/types';

import { GroupDot, timeOnDay } from './calendar-item';

/** Today's calendar on My Day: dates people added, birthdays, holidays and time off. */
export function TodayOnCalendar({ items, today }: { items: CalendarItem[]; today: string }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2">
        <span className="flex size-7 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <Calendar aria-hidden className="size-4" />
        </span>
        <CardTitle className="flex-1">On the calendar today</CardTitle>
        <Link href="/calendar" className="text-sm text-primary hover:underline">
          Open calendar
        </Link>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing on the calendar today. Add a meeting or a date to remember.
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {items.map((item) => (
              <li key={item.key} className="flex items-center gap-3 py-2.5 text-sm">
                <GroupDot group={item.group} />
                <span
                  data-sensitive={item.group === 'birthday' || item.group === 'leave' || undefined}
                  className="min-w-0 flex-1 font-medium"
                >
                  {item.title}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {timeOnDay(item, today)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
