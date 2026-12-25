'use client';

import { Copy, Link2, Mail, Send, X } from 'lucide-react';
import { useId, useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { Textarea } from '@/components/ui/textarea';
import { formatDate } from '@/lib/format';
import {
  createDocumentRequestAction,
  revokeDocumentRequestAction,
} from '@/modules/documents/actions';
import { REQUEST_LINK_DAYS } from '@/modules/documents/schemas';
import type {
  Checklist,
  ChecklistNames,
  ChecklistRecord,
  ChecklistRequest,
  ChecklistRequirement,
} from '@/modules/documents/types';

type SentResult = { emailed: boolean; emailFailed: boolean; link: string | null };

function label(requirement: ChecklistRequirement, names: ChecklistNames, onOpportunity: boolean) {
  if (requirement.level === 'item' && requirement.itemTitle) {
    return `${requirement.typeName}, ${requirement.itemTitle}`;
  }
  if (requirement.level === 'contact' && onOpportunity) {
    return `${requirement.typeName}, ${names.contact}`;
  }
  return requirement.typeName;
}

function RequestForm({
  checklist,
  record,
  names,
  onDone,
}: {
  checklist: Checklist;
  record: ChecklistRecord;
  names: ChecklistNames;
  onDone: (sent: SentResult) => void;
}) {
  const ids = useId();
  const { run, error, isPending, setError } = useActionRunner();
  const open = checklist.requirements.filter(
    (requirement) => requirement.status === 'pending' || requirement.status === 'rejected',
  );
  const [chosen, setChosen] = useState<string[]>(open.map((requirement) => requirement.id));
  const [message, setMessage] = useState('');
  const [days, setDays] = useState('14');
  const [delivery, setDelivery] = useState<'email' | 'link'>(
    checklist.customerHasEmail ? 'email' : 'link',
  );

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () =>
            createDocumentRequestAction({
              contactId: record.contactId ?? null,
              opportunityId: record.opportunityId ?? null,
              requirementIds: chosen,
              message,
              days,
              delivery,
            }),
          (sent) => onDone(sent),
        );
      }}
    >
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-medium">Documents to ask for</legend>
        {open.map((requirement) => (
          <label key={requirement.id} className="choice-card flex items-center px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={chosen.includes(requirement.id)}
              onChange={(event) =>
                setChosen((current) =>
                  event.target.checked
                    ? [...current, requirement.id]
                    : current.filter((id) => id !== requirement.id),
                )
              }
            />
            {label(requirement, names, Boolean(record.opportunityId))}
          </label>
        ))}
      </fieldset>
      <Field name={`${ids}-message`} label="Message (optional)">
        <Textarea
          id={`${ids}-message`}
          rows={2}
          maxLength={1000}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="e.g. A clear photo of each page is fine."
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name={`${ids}-days`} label="Link stays open for">
          <NativeSelect
            id={`${ids}-days`}
            value={days}
            onChange={(event) => setDays(event.target.value)}
          >
            {REQUEST_LINK_DAYS.map((value) => (
              <option key={value} value={value}>
                {value} days
              </option>
            ))}
          </NativeSelect>
        </Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Send it</legend>
          <label className="choice-card flex items-center px-3 py-2 text-sm">
            <input
              type="radio"
              name={`${ids}-delivery`}
              checked={delivery === 'email'}
              disabled={!checklist.customerHasEmail}
              onChange={() => setDelivery('email')}
            />
            By email{!checklist.customerHasEmail && ' (no address on file)'}
          </label>
          <label className="choice-card flex items-center px-3 py-2 text-sm">
            <input
              type="radio"
              name={`${ids}-delivery`}
              checked={delivery === 'link'}
              onChange={() => setDelivery('link')}
            />
            Copy a link to send another way
          </label>
        </fieldset>
      </div>
      <p className="text-xs text-muted-foreground">
        The link only lets them add files to these documents. They can’t see anything already on
        file, and you still verify what they send.
      </p>
      <FormActions>
        <ActionButton
          type="submit"
          size="sm"
          disabled={isPending}
          reason={chosen.length === 0 && 'Tick at least one document first'}
        >
          <Send aria-hidden /> {delivery === 'email' ? 'Send' : 'Create link'}
        </ActionButton>
      </FormActions>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </form>
  );
}

function RequestRow({
  request,
  via,
  canRevoke,
  timezone,
}: {
  request: ChecklistRequest;
  via: string | null;
  canRevoke: boolean;
  timezone: string;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const live = request.live;
  const arrived = request.documents.filter((document) => document.arrived).length;
  const day = (date: Date) => formatDate({ tenant: { timezone } }, date);
  return (
    <li className="flex flex-col gap-1 border-b py-2 text-xs last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {request.emailed ? (
          <Mail aria-hidden className="size-3.5 text-muted-foreground" />
        ) : (
          <Link2 aria-hidden className="size-3.5 text-muted-foreground" />
        )}
        <span className="font-medium">
          {request.emailed ? 'Emailed' : 'Link'} {day(request.createdAt)}
        </span>
        <span className="text-muted-foreground">
          by {request.createdByName ?? 'a former member'},{' '}
          {request.revokedAt
            ? `withdrawn ${day(request.revokedAt)}`
            : live
              ? `open until ${day(request.expiresAt)}`
              : `expired ${day(request.expiresAt)}`}
          {request.documents.length > 0
            ? `, ${arrived} of ${request.documents.length} in`
            : ', nothing still asked'}
        </span>
        {live && canRevoke && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto h-6 px-2"
            disabled={isPending}
            onClick={() =>
              run(() => revokeDocumentRequestAction({ id: request.id, viaOpportunityId: via }))
            }
          >
            <X aria-hidden /> Withdraw
          </Button>
        )}
      </div>
      {request.documents.length > 0 && (
        <p className="text-muted-foreground">
          {request.documents.map((document) => document.typeName).join(', ')}
        </p>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
    </li>
  );
}

/**
 * Asking the customer to upload documents through a link (ADR-106 §16), and the links already
 * sent from this record.
 */
export function RequestDocuments({
  checklist,
  record,
  names,
  canUpload,
  timezone,
}: {
  checklist: Checklist;
  record: ChecklistRecord;
  names: ChecklistNames;
  canUpload: boolean;
  timezone: string;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<SentResult | null>(null);
  const [copied, setCopied] = useState(false);
  const anyOpen = checklist.requirements.some(
    (requirement) => requirement.status === 'pending' || requirement.status === 'rejected',
  );
  const via = record.opportunityId ?? null;
  if (!canUpload && checklist.requests.length === 0) return null;
  if (!anyOpen && checklist.requests.length === 0 && !result) return null;

  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
        <span>Asked of the customer</span>
        {canUpload && anyOpen && !open && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 normal-case"
            onClick={() => {
              setResult(null);
              setOpen(true);
            }}
          >
            <Send aria-hidden /> Ask the customer
          </Button>
        )}
      </h3>
      {open && (
        <RequestForm
          checklist={checklist}
          record={record}
          names={names}
          onDone={(sent) => {
            setOpen(false);
            setCopied(false);
            setResult(sent);
          }}
        />
      )}
      {result?.emailed && (
        <Notice tone="success" role="status">
          Emailed. You’ll get a notification when they upload.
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
              aria-label="Upload link"
              className="min-w-0 flex-1 bg-background text-foreground"
              onFocus={(event) => event.target.select()}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async () => {
                // The clipboard can be refused (permissions, an insecure page); the field stays
                // selectable either way.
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
      {checklist.requests.length > 0 && (
        <ul>
          {checklist.requests.map((request) => (
            <RequestRow
              key={request.id}
              request={request}
              via={via}
              canRevoke={canUpload}
              timezone={timezone}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
