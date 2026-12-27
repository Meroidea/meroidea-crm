'use client';

import { CalendarPlus, Check, Copy } from 'lucide-react';
import { useState } from 'react';

import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { createCalendarFeedAction, revokeCalendarFeedAction } from '@/modules/calendar/actions';

/**
 * "Show in my calendar app": a private address the person's calendar app subscribes to, with their open
 * tasks (on their due day), their published shifts (ADR-117) and the calendar dates they can see
 * (ADR-141). The address is shown once.
 */
export function CalendarSubscribe({
  feed,
  includes,
}: {
  feed: { created: string; lastRead: string | null } | null;
  includes: string;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          setUrl(null);
          setCopied(false);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <CalendarPlus aria-hidden /> Show in my calendar app
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Show in your calendar app</DialogTitle>
          <DialogDescription>
            Subscribe from Google Calendar, Outlook or Apple Calendar to see {includes} there. Your
            calendar app decides how often to check for changes; Google can take up to a day. Anyone
            with the address can see them, so keep it to yourself.
          </DialogDescription>
        </DialogHeader>
        {url ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              Copy this address into your calendar app (“Add calendar” → “From URL”). It is shown
              only now{feed ? '; the earlier address has stopped working' : ''}.
            </p>
            <div className="flex gap-2">
              <Input
                readOnly
                value={url}
                aria-label="Calendar address"
                onFocus={(event) => event.target.select()}
              />
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  await navigator.clipboard.writeText(url);
                  setCopied(true);
                }}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <Button asChild variant="link" className="self-start px-0">
              <a href={url.replace(/^https:/, 'webcal:')}>Open in my calendar app</a>
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {feed && (
              <p className="text-sm text-muted-foreground">
                You have a calendar address from {feed.created}
                {feed.lastRead ? `, last read ${feed.lastRead}` : ', not read yet'}. Making a new
                one stops the old one.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={isPending}
                onClick={() =>
                  run(
                    () => createCalendarFeedAction({}),
                    (data) => setUrl(data.url),
                  )
                }
              >
                {feed ? 'Make a new address' : 'Make my calendar address'}
              </Button>
              {feed && (
                <Button
                  variant="outline"
                  disabled={isPending}
                  onClick={() => run(() => revokeCalendarFeedAction({}))}
                >
                  Turn it off
                </Button>
              )}
            </div>
          </div>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </DialogContent>
    </Dialog>
  );
}
