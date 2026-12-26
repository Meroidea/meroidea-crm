'use client';

import { MailCheck, Send } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Field } from '@/components/forms/field';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { approveEmailAction, declineEmailAction } from '../actions';
import type { EmailApproval } from '../types';

/** Emails automations prepared, each waiting for a person's OK (ADR-148). */
export function EmailApprovals({ items, total }: { items: EmailApproval[]; total: number }) {
  if (total === 0) return null;
  return (
    <section
      aria-labelledby="approvals-title"
      className="flex flex-col gap-3 rounded-2xl border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <MailCheck aria-hidden className="size-5 text-primary" />
        <h2 id="approvals-title" className="font-heading text-base font-semibold">
          Waiting for your OK
        </h2>
        <Badge variant="secondary">{total}</Badge>
      </div>
      <p className="max-w-prose text-sm text-muted-foreground">
        Your automations prepared these emails. Nothing goes until you send it, and it goes in your
        name.
      </p>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <Approval key={item.runId} item={item} />
        ))}
      </ul>
      {total > items.length && (
        <p className="text-xs text-muted-foreground">
          The {items.length} oldest are shown. The rest appear as you answer these.
        </p>
      )}
    </section>
  );
}

function Approval({ item }: { item: EmailApproval }) {
  const { run, error, isPending, setError } = useActionRunner();
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const id = `approval-${item.runId}`;

  return (
    <li className="rounded-xl border p-3.5" aria-label={`Email about ${item.about}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="min-w-0 text-sm font-medium break-words">
          {item.toName ? `To ${item.toName}` : item.automationName}
          {item.to && (
            <span className="block text-xs font-normal break-all text-muted-foreground">
              {item.to}
            </span>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {item.automationName}, about{' '}
          <Link href={item.href} className="text-primary underline underline-offset-4">
            {item.about}
          </Link>
        </p>
      </div>
      {item.problem ? (
        <p className="mt-2 text-sm text-muted-foreground">{item.problem}</p>
      ) : (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm text-pretty break-words">
            {subject || 'No subject'}{' '}
            <span className="text-xs font-medium text-primary">Read or change it</span>
          </summary>
          <div className="mt-3 flex flex-col gap-3">
            <Field name={`${id}-subject`} label="Subject">
              <Input
                id={`${id}-subject`}
                value={subject}
                maxLength={200}
                onChange={(event) => setSubject(event.target.value)}
              />
            </Field>
            <Field name={`${id}-body`} label="Email">
              <Textarea
                id={`${id}-body`}
                rows={10}
                value={body}
                maxLength={6000}
                onChange={(event) => setBody(event.target.value)}
              />
            </Field>
          </div>
        </details>
      )}
      <ErrorNote error={error} size="sm" onDismiss={() => setError(null)} />
      <div className="mt-3 flex flex-wrap gap-2">
        {!item.problem && (
          <Button
            type="button"
            size="sm"
            disabled={isPending}
            onClick={() => run(() => approveEmailAction({ runId: item.runId, subject, body }))}
          >
            <Send aria-hidden /> {isPending ? 'Sending…' : 'Send it'}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isPending}
          onClick={() => run(() => declineEmailAction({ runId: item.runId }))}
        >
          {item.problem ? 'Dismiss' : 'Don’t send'}
        </Button>
      </div>
    </li>
  );
}
