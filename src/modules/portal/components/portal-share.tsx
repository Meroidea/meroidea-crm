'use client';

import { Copy, Link2, Mail, Send, X } from 'lucide-react';
import { useId, useState } from 'react';

import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { formatDate } from '@/lib/format';
import { createPortalLinkAction, revokePortalLinkAction } from '@/modules/portal/actions';
import type { PortalLinkRow } from '@/modules/portal/queries';
import { PORTAL_LINK_DAYS } from '@/modules/portal/schemas';

type Shared = { emailed: boolean; emailFailed: boolean; link: string | null };

function LinkRow({ link, timezone }: { link: PortalLinkRow; timezone: string }) {
  const { run, error, isPending, setError } = useActionRunner();
  const day = (date: Date) => formatDate({ tenant: { timezone } }, date);
  return (
    <li className="flex flex-col gap-1 border-b py-2 text-xs last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {link.emailed ? (
          <Mail aria-hidden className="size-3.5 text-muted-foreground" />
        ) : (
          <Link2 aria-hidden className="size-3.5 text-muted-foreground" />
        )}
        <span className="font-medium">
          {link.emailed ? 'Emailed' : 'Link'} {day(link.createdAt)}
        </span>
        <span className="text-muted-foreground">
          by {link.createdByName ?? 'a former member'},{' '}
          {link.revokedAt
            ? `closed ${day(link.revokedAt)}`
            : link.live
              ? `open until ${day(link.expiresAt)}`
              : `expired ${day(link.expiresAt)}`}
          {link.lastViewedAt ? `, last opened ${day(link.lastViewedAt)}` : ', not opened yet'}
        </span>
        {link.live && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto h-6 px-2"
            disabled={isPending}
            onClick={() => run(() => revokePortalLinkAction({ id: link.id }))}
          >
            <X aria-hidden /> Close
          </Button>
        )}
      </div>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </li>
  );
}

/**
 * Sharing the client portal (ADR-116): a private page where the customer follows their own
 * opportunities and projects, answers quotes and uploads what was asked for. From an opportunity
 * the link shows that opportunity only (and the person's own quotes and requests).
 */
export function PortalShare({
  record,
  hasEmail,
  links,
  timezone,
  scopeNote,
}: {
  record: { contactId: string | null; opportunityId: string | null };
  hasEmail: boolean;
  links: PortalLinkRow[];
  timezone: string;
  scopeNote: string;
}) {
  const ids = useId();
  const { run, error, isPending, setError } = useActionRunner();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<(typeof PORTAL_LINK_DAYS)[number]>('30');
  const [delivery, setDelivery] = useState<'email' | 'copy'>(hasEmail ? 'email' : 'copy');
  const [result, setResult] = useState<Shared | null>(null);
  const [copied, setCopied] = useState(false);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{scopeNote}</p>
        {!open && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setResult(null);
              setOpen(true);
            }}
          >
            <Send aria-hidden /> Share
          </Button>
        )}
      </div>
      {open && (
        <form
          className="flex flex-col gap-3 rounded-lg border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            run(
              () =>
                createPortalLinkAction({
                  contactId: record.contactId,
                  opportunityId: record.opportunityId,
                  days,
                  delivery,
                }),
              (shared) => {
                setOpen(false);
                setCopied(false);
                setResult(shared);
              },
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field name={`${ids}-days`} label="Link stays open for">
              <NativeSelect
                id={`${ids}-days`}
                value={days}
                onChange={(event) => setDays(event.target.value as typeof days)}
              >
                {PORTAL_LINK_DAYS.map((value) => (
                  <option key={value} value={value}>
                    {value} days
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-sm font-medium">Send it</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`${ids}-delivery`}
                  className="size-4 accent-primary"
                  checked={delivery === 'email'}
                  disabled={!hasEmail}
                  onChange={() => setDelivery('email')}
                />
                By email{!hasEmail && ' (no address on file)'}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`${ids}-delivery`}
                  className="size-4 accent-primary"
                  checked={delivery === 'copy'}
                  onChange={() => setDelivery('copy')}
                />
                Copy a link to send another way
              </label>
            </fieldset>
          </div>
          <p className="text-xs text-muted-foreground">
            They see where things are up to (stage names and progress, never notes or amounts),
            quotes sent to them, and documents you asked for. Anyone with the link can see it, so
            close it if it goes to the wrong person.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isPending}>
              <Send aria-hidden /> {delivery === 'email' ? 'Send' : 'Create link'}
            </Button>
          </div>
          <ErrorNote error={error} onDismiss={() => setError(null)} />
        </form>
      )}
      {result?.emailed && (
        <Notice tone="success" role="status">
          Emailed to the customer.
        </Notice>
      )}
      {result?.link && (
        <Notice
          tone="warning"
          role="status"
          title={result.emailFailed ? 'Email not sent' : 'Link ready'}
        >
          <p>
            {result.emailFailed
              ? 'The email could not be sent. Copy this link and send it to them another way. It won’t be shown again.'
              : 'Copy this link and send it to them. It won’t be shown again.'}
          </p>
          <div className="mt-2 flex gap-2">
            <Input
              readOnly
              value={result.link}
              aria-label="Client portal link"
              className="min-w-0 flex-1 bg-background text-foreground"
              onFocus={(event) => event.target.select()}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.link!);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              <Copy aria-hidden /> {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </Notice>
      )}
      {links.length > 0 && (
        <ul>
          {links.map((link) => (
            <LinkRow key={link.id} link={link} timezone={timezone} />
          ))}
        </ul>
      )}
    </section>
  );
}
