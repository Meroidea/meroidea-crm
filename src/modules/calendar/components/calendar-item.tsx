import { cn } from '@/lib/utils';
import type { CalendarGroup, CalendarItem } from '@/modules/calendar/types';

/** The colour of a kind of date. The words beside it always say what it is too. */
export const groupColour = (group: CalendarGroup) => `var(--calendar-${group})`;

export function GroupDot({ group, className }: { group: CalendarGroup; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('size-2 shrink-0 rounded-full', className)}
      style={{ backgroundColor: groupColour(group) }}
    />
  );
}

/** "9:00 am" from "09:00". */
export function clock(time: string): string {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

/** The time as one day of the item shows it: a date over several days starts once and ends once. */
export function timeOnDay(item: CalendarItem, day: string): string {
  if (!item.time) return 'All day';
  if (item.startsOn === item.endsOn) {
    if (item.time.end === item.time.start && item.group !== 'shift') return clock(item.time.start);
    const overnight = item.time.end <= item.time.start;
    return `${clock(item.time.start)} to ${clock(item.time.end)}${overnight ? ' (next day)' : ''}`;
  }
  if (day === item.startsOn) return `From ${clock(item.time.start)}`;
  if (day === item.endsOn) return `Until ${clock(item.time.end)}`;
  return 'All day';
}
