'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Inbox, RefreshCw, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { useForm, type UseFormReturn } from 'react-hook-form';
import type { z } from 'zod';

import { FormActions } from '@/components/forms/form-actions';
import { Field } from '@/components/forms/field';
import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { PasswordInput } from '@/components/ui/password-input';
import {
  checkMailboxNowAction,
  connectMailboxAction,
  updateMailboxAction,
} from '@/modules/social/actions';

import { mailboxConnectSchema, mailboxUpdateSchema } from '../schemas';

type ConnectValues = z.input<typeof mailboxConnectSchema>;
type ConnectOutput = z.output<typeof mailboxConnectSchema>;
type UpdateValues = z.input<typeof mailboxUpdateSchema>;
type UpdateOutput = z.output<typeof mailboxUpdateSchema>;

type ServerFields = {
  imapHost: string;
  imapPort: unknown;
  smtpHost: string;
  smtpPort: unknown;
  username: string;
  password?: string | null | undefined;
};

/** The two servers and the sign-in, shared by connecting and changing a mailbox. */
function ServerInputs<T extends ServerFields>({
  form,
  idPrefix,
  passwordHint,
}: {
  // Both forms carry these fields; the narrower type keeps register() simple here.
  form: Pick<UseFormReturn<T>, 'register' | 'formState'>;
  idPrefix: string;
  passwordHint: string;
}) {
  const f = form as unknown as Pick<UseFormReturn<ServerFields>, 'register' | 'formState'>;
  const errors = f.formState.errors;
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field
          name={id('imapHost')}
          label="Incoming server (IMAP)"
          error={errors.imapHost?.message}
        >
          <Input
            id={id('imapHost')}
            autoCapitalize="off"
            spellCheck={false}
            placeholder="imap.example.com"
            {...f.register('imapHost')}
          />
        </Field>
        <Field name={id('imapPort')} label="Port" error={errors.imapPort?.message}>
          <NativeSelect id={id('imapPort')} {...f.register('imapPort')}>
            <option value="993">993 (SSL)</option>
            <option value="143">143 (STARTTLS)</option>
          </NativeSelect>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <Field
          name={id('smtpHost')}
          label="Outgoing server (SMTP)"
          error={errors.smtpHost?.message}
        >
          <Input
            id={id('smtpHost')}
            autoCapitalize="off"
            spellCheck={false}
            placeholder="smtp.example.com"
            {...f.register('smtpHost')}
          />
        </Field>
        <Field name={id('smtpPort')} label="Port" error={errors.smtpPort?.message}>
          <NativeSelect id={id('smtpPort')} {...f.register('smtpPort')}>
            <option value="465">465 (SSL)</option>
            <option value="587">587 (STARTTLS)</option>
          </NativeSelect>
        </Field>
      </div>
      <Field
        name={id('username')}
        label="Sign-in name"
        error={errors.username?.message}
        hint="Usually the full email address."
      >
        <Input
          id={id('username')}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          {...f.register('username')}
        />
      </Field>
      <Field
        name={id('password')}
        label="App password"
        error={errors.password?.message}
        hint={passwordHint}
      >
        <PasswordInput
          id={id('password')}
          autoComplete="new-password"
          {...f.register('password')}
        />
      </Field>
    </>
  );
}

/**
 * Connects the business's own mailbox (ADR-117): Meroidea reads its new mail into Email and sends
 * replies through its own server, so customers see the business's usual address.
 */
export function MailboxConnect({
  defaultName,
  contactLabel,
  crm,
}: {
  defaultName: string;
  contactLabel: string;
  crm: boolean;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [connected, setConnected] = useState<string | null>(null);
  const form = useForm<ConnectValues, unknown, ConnectOutput>({
    resolver: zodResolver(mailboxConnectSchema),
    defaultValues: {
      name: defaultName,
      address: '',
      imapHost: '',
      imapPort: '993',
      smtpHost: '',
      smtpPort: '465',
      username: '',
      password: '',
      createLeadForUnknown: crm,
    },
  });
  const errors = form.formState.errors;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={form.handleSubmit((values) =>
        run(
          () => connectMailboxAction(values),
          (data) => {
            setConnected(data.address);
            form.reset({ ...values, address: '', username: '', password: '' });
          },
        ),
      )}
    >
      <Field
        name="mailbox-name"
        label="Shown as"
        error={errors.name?.message}
        hint="The sender's name on replies."
      >
        <Input id="mailbox-name" {...form.register('name')} />
      </Field>
      <Field name="mailbox-address" label="Email address" error={errors.address?.message}>
        <Input
          id="mailbox-address"
          type="email"
          autoCapitalize="off"
          spellCheck={false}
          {...form.register('address', {
            onChange: (event: { target: { value: string } }) => {
              if (!form.getFieldState('username').isDirty) {
                form.setValue('username', event.target.value);
              }
            },
          })}
        />
      </Field>
      <ServerInputs
        form={form}
        idPrefix="mailbox"
        passwordHint="Create one in your email provider's security settings. It is stored encrypted and never shown again."
      />
      {crm && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            {...form.register('createLeadForUnknown')}
          />
          Make a new lead when someone who is not a {contactLabel.toLowerCase()} writes
        </label>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {connected && (
        <Notice tone="success" role="status" onDismiss={() => setConnected(null)}>
          Connected <span className="font-medium">{connected}</span>. Mail from the last three days
          is being read in; new mail follows while the app is in use.
        </Notice>
      )}
      <FormActions>
        <Button type="submit" disabled={isPending}>
          <Inbox aria-hidden /> {isPending ? 'Checking the servers…' : 'Connect mailbox'}
        </Button>
      </FormActions>
    </form>
  );
}

export type MailboxView = {
  accountId: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  username: string;
  /** Already formatted in the business's time zone. */
  lastChecked: string | null;
  lastError: string | null;
};

/** A connected mailbox: when it was last read, "Check now" and, for managers, its settings. */
export function MailboxStatus({
  mailbox,
  canManage,
}: {
  mailbox: MailboxView;
  canManage: boolean;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-muted-foreground">
        {mailbox.imapHost},{' '}
        {mailbox.lastChecked ? `last checked ${mailbox.lastChecked}` : 'not checked yet'}
      </p>
      {mailbox.lastError && <Notice tone="error">{mailbox.lastError}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={() =>
            run(
              () => checkMailboxNowAction({ accountId: mailbox.accountId }),
              (data) =>
                setNote(
                  data.busy
                    ? 'It is being checked already.'
                    : data.stored === 0
                      ? 'No new mail.'
                      : `${data.stored} new ${data.stored === 1 ? 'email' : 'emails'}.`,
                ),
            )
          }
        >
          <RefreshCw aria-hidden className={isPending ? 'animate-spin' : undefined} />
          {isPending ? 'Checking…' : 'Check now'}
        </Button>
        {canManage && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
            <Settings2 aria-hidden /> Mailbox settings
          </Button>
        )}
      </div>
      {note && (
        <Notice tone="info" role="status" onDismiss={() => setNote(null)}>
          {note}
        </Notice>
      )}
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {canManage && (
        <MailboxSettingsDialog mailbox={mailbox} open={editing} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}

function MailboxSettingsDialog({
  mailbox,
  open,
  onClose,
}: {
  mailbox: MailboxView;
  open: boolean;
  onClose: () => void;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const form = useForm<UpdateValues, unknown, UpdateOutput>({
    resolver: zodResolver(mailboxUpdateSchema),
    defaultValues: {
      accountId: mailbox.accountId,
      imapHost: mailbox.imapHost,
      imapPort: String(mailbox.imapPort),
      smtpHost: mailbox.smtpHost,
      smtpPort: String(mailbox.smtpPort),
      username: mailbox.username,
      password: '',
    },
  });
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mailbox settings</DialogTitle>
          <DialogDescription>
            Both servers are signed in to before the change is saved.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={form.handleSubmit((values) =>
            run(
              () => updateMailboxAction(values),
              () => {
                form.reset({ ...values, password: '' });
                onClose();
              },
            ),
          )}
        >
          <ServerInputs
            form={form}
            idPrefix={`mailbox-${mailbox.accountId}`}
            passwordHint="Leave empty to keep the current one."
          />
          <ErrorNote error={error} onDismiss={() => setError(null)} />
          <FormActions>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Checking the servers…' : 'Save'}
            </Button>
          </FormActions>
        </form>
      </DialogContent>
    </Dialog>
  );
}
