'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Check,
  Copy,
  KeyRound,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Field, fieldA11y } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  createWebhookKeyAction,
  deleteWebhookEndpointAction,
  retryDeliveryAction,
  revokeWebhookKeyAction,
  rotateEndpointSecretAction,
  saveWebhookEndpointAction,
  saveWebhookKeySettingsAction,
  sendTestDeliveryAction,
  setEndpointActiveAction,
} from '@/modules/webhooks/actions';
import { WEBHOOK_KEY_KINDS, webhookEventLabel } from '@/modules/webhooks/events';
import {
  createWebhookKeySchema,
  webhookEndpointSchema,
  webhookKeySettingsSchema,
  type WebhookEndpointValues,
  type WebhookKeySettingsValues,
} from '@/modules/webhooks/schemas';

export type KeyView = {
  id: string;
  name: string;
  kind: string;
  keyPrefix: string;
  settings: {
    bankAccountId?: string | null;
    incomeAccountId?: string | null;
    taxCodeId?: string | null;
  };
  actsAs: string | null;
  lastUsed: string | null;
  revoked: boolean;
};

export type EndpointView = {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
  pausedReason: string | null;
  lastSuccess: string | null;
  lastFailure: string | null;
  actsAs: string | null;
};

export type DeliveryView = {
  id: string;
  endpointName: string;
  eventType: string;
  status: string;
  attempts: number;
  error: string | null;
  at: string;
};

export type ReceiptView = {
  id: string;
  keyName: string;
  outcome: string;
  message: string | null;
  at: string;
};

type Choice = { id: string; label: string };
export type PostingChoices = {
  banks: Choice[];
  incomeAccounts: Choice[];
  taxCodes: Choice[];
} | null;

/** A secret shown once, with a Copy button. */
function SecretOnce({ value, note }: { value: string; note: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{note}</p>
      <div className="flex items-center gap-2">
        <Input readOnly value={value} className="font-mono text-xs" aria-label="Secret" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

function SecretDialog({
  secret,
  title,
  note,
  onClose,
}: {
  secret: string | null;
  title: string;
  note: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={secret !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            It is shown only now. Copy it before you close this.
          </DialogDescription>
        </DialogHeader>
        {secret && <SecretOnce value={secret} note={note} />}
        <Button type="button" onClick={onClose}>
          Done
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function statusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'sent' || status === 'applied') return 'default';
  if (status === 'abandoned' || status === 'refused') return 'destructive';
  if (status === 'failed') return 'outline';
  return 'secondary';
}

/* ------------------------------------------------------------------ keys (inbound) */

function NewKeyDialog({ kinds }: { kinds: { key: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<{ name: string; kind: 'pos_sales' | 'invoice_status' }>({
    resolver: zodResolver(createWebhookKeySchema, undefined, { raw: true }),
    defaultValues: { name: '', kind: (kinds[0]?.key ?? 'pos_sales') as 'pos_sales' },
  });
  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await createWebhookKeyAction(values);
    if (!result.ok) {
      setFormError(result.error.message);
      return;
    }
    setOpen(false);
    reset();
    setSecret(result.data.key);
    router.refresh();
  });
  return (
    <>
      <ActionButton
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        reason={kinds.length === 0 && 'There is nothing to connect for the features you have'}
      >
        <Plus aria-hidden /> New key
      </ActionButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New key</DialogTitle>
            <DialogDescription>
              Your other system sends it with each call. It acts as you: it can do only what you
              can, and every change is in the audit log.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
            <Field name="name" label="Name" error={errors.name?.message} required>
              <Input
                {...fieldA11y('name', errors.name?.message)}
                {...register('name')}
                placeholder="Front counter till"
              />
            </Field>
            <Field name="kind" label="What it sends" error={errors.kind?.message} required>
              <NativeSelect {...fieldA11y('kind', errors.kind?.message)} {...register('kind')}>
                {kinds.map((kind) => (
                  <option key={kind.key} value={kind.key}>
                    {kind.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <ErrorNote error={formError} onDismiss={() => setFormError(null)} />
            <Button type="submit" disabled={isSubmitting}>
              Make the key
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <SecretDialog
        secret={secret}
        title="Your new key"
        note="Send it as “Authorization: Bearer <key>”. We keep only a fingerprint of it."
        onClose={() => setSecret(null)}
      />
    </>
  );
}

function KeySettingsDialog({
  webhookKey,
  posting,
  open,
  onOpenChange,
}: {
  webhookKey: KeyView;
  posting: PostingChoices;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<WebhookKeySettingsValues, unknown, WebhookKeySettingsValues>({
    resolver: zodResolver(webhookKeySettingsSchema, undefined, { raw: true }),
    values: {
      id: webhookKey.id,
      name: webhookKey.name,
      bankAccountId: webhookKey.settings.bankAccountId ?? '',
      incomeAccountId: webhookKey.settings.incomeAccountId ?? '',
      taxCodeId: webhookKey.settings.taxCodeId ?? '',
    },
  });
  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await saveWebhookKeySettingsAction(values);
    if (!result.ok) {
      setFormError(Object.values(result.error.fieldErrors ?? {})[0]?.[0] ?? result.error.message);
      return;
    }
    onOpenChange(false);
    router.refresh();
  });
  const showPosting = webhookKey.kind === 'pos_sales' && posting !== null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Key settings</DialogTitle>
          <DialogDescription>Saving makes this key act as you from now on.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field name="name" label="Name" error={errors.name?.message} required>
            <Input {...fieldA11y('name', errors.name?.message)} {...register('name')} />
          </Field>
          {showPosting && (
            <>
              <p className="text-sm text-muted-foreground">
                Post each day to the books as it arrives. Leave both accounts empty to only keep the
                daily sales list.
              </p>
              <Field name="bankAccountId" label="Bank account the takings go into">
                <NativeSelect {...register('bankAccountId')}>
                  <option value="">Don’t post</option>
                  {posting.banks.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field name="incomeAccountId" label="Income account">
                <NativeSelect {...register('incomeAccountId')}>
                  <option value="">Don’t post</option>
                  {posting.incomeAccounts.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field name="taxCodeId" label="Tax code for the taxed part">
                <NativeSelect {...register('taxCodeId')}>
                  <option value="">No tax</option>
                  {posting.taxCodes.map((choice) => (
                    <option key={choice.id} value={choice.id}>
                      {choice.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </>
          )}
          <ErrorNote error={formError} onDismiss={() => setFormError(null)} />
          <Button type="submit" disabled={isSubmitting}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function KeyRow({ webhookKey, posting }: { webhookKey: KeyView; posting: PostingChoices }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { run, error, isPending, setError } = useActionRunner();
  const kind = WEBHOOK_KEY_KINDS.find((candidate) => candidate.key === webhookKey.kind);
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <KeyRound aria-hidden className="size-4 text-muted-foreground" />
          {webhookKey.name}
          {webhookKey.revoked && <Badge variant="destructive">Revoked</Badge>}
        </p>
        <p className="text-sm text-muted-foreground">
          {kind?.label ?? webhookKey.kind},{' '}
          <span className="font-mono">{webhookKey.keyPrefix}…</span>
          {webhookKey.actsAs && `, acts as ${webhookKey.actsAs}`}
          {`, ${webhookKey.lastUsed ? `last used ${webhookKey.lastUsed}` : 'not used yet'}`}
        </p>
        {kind && (
          <p className="font-mono text-xs break-all text-muted-foreground">
            POST /api/webhooks/in/{kind.path}
          </p>
        )}
        <ErrorNote error={error} onDismiss={() => setError(null)} />
      </div>
      {!webhookKey.revoked && (
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden /> Settings
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirm(true)}>
            <Trash2 aria-hidden /> Revoke
          </Button>
        </div>
      )}
      <KeySettingsDialog
        webhookKey={webhookKey}
        posting={posting}
        open={editing}
        onOpenChange={setEditing}
      />
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke this key?</AlertDialogTitle>
            <AlertDialogDescription>
              Calls with it are refused at once. This cannot be undone; make a new key instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={isPending}
              onClick={() =>
                run(
                  () => revokeWebhookKeyAction({ id: webhookKey.id }),
                  () => setConfirm(false),
                )
              }
            >
              Revoke
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export function WebhookKeys({
  keys,
  kinds,
  posting,
}: {
  keys: KeyView[];
  kinds: { key: string; label: string }[];
  posting: PostingChoices;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div>
        <NewKeyDialog kinds={kinds} />
      </div>
      {keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No keys yet. Create one for each system that sends information to Meroidea.
        </p>
      ) : (
        <ul className="divide-y">
          {keys.map((webhookKey) => (
            <KeyRow key={webhookKey.id} webhookKey={webhookKey} posting={posting} />
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- endpoints (outbound) */

function EndpointDialog({
  endpoint,
  events,
  open,
  onOpenChange,
  onSecret,
}: {
  endpoint: EndpointView | null;
  events: { key: string; label: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSecret: (secret: string) => void;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<WebhookEndpointValues, unknown, WebhookEndpointValues>({
    resolver: zodResolver(webhookEndpointSchema, undefined, { raw: true }),
    values: {
      name: endpoint?.name ?? '',
      url: endpoint?.url ?? '',
      events: (endpoint?.events ?? []) as WebhookEndpointValues['events'],
    },
  });
  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await saveWebhookEndpointAction({
      ...values,
      ...(endpoint ? { id: endpoint.id } : {}),
    });
    if (!result.ok) {
      for (const [field, messages] of Object.entries(result.error.fieldErrors ?? {})) {
        setError(field as keyof WebhookEndpointValues, { message: messages[0] });
      }
      setFormError(result.error.message);
      return;
    }
    onOpenChange(false);
    if (result.data.secret) onSecret(result.data.secret);
    router.refresh();
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{endpoint ? 'Change endpoint' : 'Add an endpoint'}</DialogTitle>
          <DialogDescription>
            We send a signed JSON POST to this address when the events you choose happen. What it
            contains is what you can see; saving makes it act as you.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field name="name" label="Name" error={errors.name?.message} required>
            <Input
              {...fieldA11y('name', errors.name?.message)}
              {...register('name')}
              placeholder="Accounting sync"
            />
          </Field>
          <Field name="url" label="Address" error={errors.url?.message} required>
            <Input
              {...fieldA11y('url', errors.url?.message)}
              {...register('url')}
              inputMode="url"
              placeholder="https://hooks.example.com/meroidea"
            />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Events</legend>
            {events.map((event) => (
              <label key={event.key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  value={event.key}
                  {...register('events')}
                  className="size-4"
                />
                {event.label}
                <span className="font-mono text-xs text-muted-foreground">{event.key}</span>
              </label>
            ))}
            {errors.events?.message && (
              <p className="text-sm text-destructive-text">{errors.events.message}</p>
            )}
          </fieldset>
          <ErrorNote error={formError} onDismiss={() => setFormError(null)} />
          <Button type="submit" disabled={isSubmitting}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EndpointRow({
  endpoint,
  events,
  onSecret,
}: {
  endpoint: EndpointView;
  events: { key: string; label: string }[];
  onSecret: (secret: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { run, error, isPending, setError } = useActionRunner();
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {endpoint.name}
            <Badge variant={endpoint.isActive ? 'default' : 'secondary'}>
              {endpoint.isActive ? 'On' : 'Paused'}
            </Badge>
          </p>
          <p className="text-sm break-all text-muted-foreground">{endpoint.url}</p>
          <p className="text-xs text-muted-foreground">
            {endpoint.events.map(webhookEventLabel).join(', ')}
          </p>
          <p className="text-xs text-muted-foreground">
            {endpoint.actsAs && `Acts as ${endpoint.actsAs}`}
            {endpoint.lastSuccess && `, last delivered ${endpoint.lastSuccess}`}
            {endpoint.lastFailure && `, last failed ${endpoint.lastFailure}`}
          </p>
          {endpoint.pausedReason && (
            <p className="text-sm text-destructive-text">{endpoint.pausedReason}</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
          <Pencil aria-hidden /> Change
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={() => run(() => sendTestDeliveryAction({ id: endpoint.id }))}
        >
          <Send aria-hidden /> Send a test
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={() =>
            run(() => setEndpointActiveAction({ id: endpoint.id, active: !endpoint.isActive }))
          }
        >
          {endpoint.isActive ? <Pause aria-hidden /> : <Play aria-hidden />}
          {endpoint.isActive ? 'Pause' : 'Turn on'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={() =>
            run(
              () => rotateEndpointSecretAction({ id: endpoint.id }),
              (data) => onSecret(data.secret),
            )
          }
        >
          <RefreshCw aria-hidden /> New secret
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirm(true)}>
          <Trash2 aria-hidden /> Remove
        </Button>
      </div>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      <EndpointDialog
        endpoint={endpoint}
        events={events}
        open={editing}
        onOpenChange={setEditing}
        onSecret={onSecret}
      />
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this endpoint?</AlertDialogTitle>
            <AlertDialogDescription>
              Nothing more is sent to it, including deliveries still waiting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={isPending}
              onClick={() =>
                run(
                  () => deleteWebhookEndpointAction({ id: endpoint.id }),
                  () => setConfirm(false),
                )
              }
            >
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export function WebhookEndpoints({
  endpoints,
  events,
}: {
  endpoints: EndpointView[];
  events: { key: string; label: string }[];
}) {
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <ActionButton
          type="button"
          size="sm"
          onClick={() => setAdding(true)}
          reason={events.length === 0 && 'There are no events for the features you have'}
        >
          <Plus aria-hidden /> Add an endpoint
        </ActionButton>
      </div>
      {endpoints.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No endpoints yet. Add the address that should be told when something changes.
        </p>
      ) : (
        <ul className="divide-y">
          {endpoints.map((endpoint) => (
            <EndpointRow
              key={endpoint.id}
              endpoint={endpoint}
              events={events}
              onSecret={setSecret}
            />
          ))}
        </ul>
      )}
      <EndpointDialog
        endpoint={null}
        events={events}
        open={adding}
        onOpenChange={setAdding}
        onSecret={setSecret}
      />
      <SecretDialog
        secret={secret}
        title="Signing secret"
        note="Check each request's Meroidea-Signature header with it (HMAC-SHA256 of “timestamp.body”)."
        onClose={() => setSecret(null)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------ activity */

export function DeliveryList({ deliveries }: { deliveries: DeliveryView[] }) {
  const { run, error, isPending, setError } = useActionRunner();
  if (deliveries.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing sent yet.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      <ul className="divide-y">
        {deliveries.map((delivery) => (
          <li
            key={delivery.id}
            className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <Badge variant={statusVariant(delivery.status)}>{delivery.status}</Badge>
                <span className="font-medium">{webhookEventLabel(delivery.eventType)}</span>
                <span className="text-muted-foreground">to {delivery.endpointName}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {delivery.at}
                {delivery.attempts > 1 && `, ${delivery.attempts} tries`}
                {delivery.error && `, ${delivery.error}`}
              </p>
            </div>
            {(delivery.status === 'failed' || delivery.status === 'abandoned') && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                onClick={() => run(() => retryDeliveryAction({ id: delivery.id }))}
              >
                <RotateCcw aria-hidden /> Send again
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReceiptList({ receipts }: { receipts: ReceiptView[] }) {
  if (receipts.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing received yet.</p>;
  }
  return (
    <ul className="divide-y">
      {receipts.map((receipt) => (
        <li key={receipt.id} className="py-2 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(receipt.outcome)}>{receipt.outcome}</Badge>
            <span className="font-medium">{receipt.keyName}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {receipt.at}
            {receipt.message && `, ${receipt.message}`}
          </p>
        </li>
      ))}
    </ul>
  );
}
