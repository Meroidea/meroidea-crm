'use client';

import { Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatCalendarDate } from '@/lib/format';
import { deleteCalendarEntryAction } from '@/modules/calendar/actions';
import { ENTRY_KIND_LABELS, REPEAT_LABELS } from '@/modules/calendar/schemas';
import type { CalendarEntry, CalendarGroup, CalendarItem } from '@/modules/calendar/types';

import { clock, timeOnDay } from './calendar-item';

/** What a date from another area is, and the page it is looked after on. */
const SOURCES: Partial<Record<CalendarGroup, { what: string; open: string }>> = {
  birthday: { what: 'Birthday, from the staff record', open: 'Open staff profile' },
  holiday: { what: 'Public holiday, from the roster settings', open: '' },
  shift: { what: 'Your shift', open: 'Open roster' },
  leave: { what: 'Approved time off', open: 'Open time off' },
  task: { what: 'A task due this day', open: 'Open My Day' },
  project: { what: 'A project due this day', open: 'Open project' },
};

function when(item: CalendarItem): string {
  if (item.startsOn === item.endsOn) {
    const day = formatCalendarDate(item.startsOn);
    return item.time ? `${day}, ${timeOnDay(item, item.startsOn)}` : day;
  }
  const at = (time: string | undefined) => (time ? `, ${clock(time)}` : '');
  return `${formatCalendarDate(item.startsOn)}${at(item.time?.start)} to ${formatCalendarDate(item.endsOn)}${at(item.time?.end)}`;
}

function Row({ label, children }: { label: string; children: string }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

export function ItemDetails({
  item,
  entry,
  onClose,
  onEdit,
  onDeleted,
}: {
  item: CalendarItem;
  entry: CalendarEntry | null;
  onClose: () => void;
  onEdit: (entry: CalendarEntry) => void;
  onDeleted: (title: string) => void;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [confirming, setConfirming] = useState(false);
  const source = entry ? null : SOURCES[item.group];

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{item.title}</DialogTitle>
            <DialogDescription>
              {entry ? ENTRY_KIND_LABELS[entry.kind] : source?.what}
            </DialogDescription>
          </DialogHeader>
          <dl className="divide-y text-sm">
            <Row label="When">{when(item)}</Row>
            {entry && entry.repeats !== 'none' && (
              <Row label="Repeats">
                {entry.repeatsUntil
                  ? `${REPEAT_LABELS[entry.repeats]} until ${formatCalendarDate(entry.repeatsUntil)}`
                  : REPEAT_LABELS[entry.repeats]}
              </Row>
            )}
            {entry?.location && <Row label="Place">{entry.location}</Row>}
            {entry?.note && <Row label="Details">{entry.note}</Row>}
            {entry && <Row label="Shared with">{entry.sharedWith}</Row>}
            {entry && !entry.isMine && <Row label="Added by">{entry.ownerName}</Row>}
          </dl>
          <ErrorNote error={error} onDismiss={() => setError(null)} />
          {(entry?.canEdit || entry?.canDelete || (item.href && source?.open)) && (
            <DialogFooter>
              {entry?.canDelete && (
                <Button
                  variant="destructive"
                  disabled={isPending}
                  onClick={() => setConfirming(true)}
                >
                  <Trash2 aria-hidden /> Remove
                </Button>
              )}
              {entry?.canEdit && (
                <Button disabled={isPending} onClick={() => onEdit(entry)}>
                  <Pencil aria-hidden /> Change
                </Button>
              )}
              {item.href && source?.open && (
                <Button asChild variant="outline">
                  <Link href={item.href}>{source.open}</Link>
                </Button>
              )}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      {entry && (
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove “{entry.title}”?</AlertDialogTitle>
              <AlertDialogDescription>
                {entry.repeats === 'none' ? 'It leaves' : 'It repeats, and every repeat leaves'} the
                calendar{entry.audience === 'me' ? '' : ' for everyone it is shared with'}. This
                can’t be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() =>
                  run(
                    () => deleteCalendarEntryAction({ id: entry.id }),
                    () => onDeleted(entry.title),
                  )
                }
              >
                Remove
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
