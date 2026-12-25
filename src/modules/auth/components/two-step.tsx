'use client';

import { ShieldCheck, Smartphone } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { FormSteps } from '@/components/forms/form-steps';
import { announceNavigation } from '@/components/motion/navigation-progress';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import type { ActionResult } from '@/lib/errors';
import {
  confirmTwoStepAction,
  enterTwoStepCodeAction,
  removeTwoStepAction,
  startTwoStepAction,
} from '@/modules/auth/two-step-actions';

/** The six digits. Sent by itself once the last one is typed or pasted. */
function CodeForm({
  send,
  onDone,
  button,
  autoFocus = false,
}: {
  send: (code: string) => Promise<ActionResult<null>>;
  onDone: () => void;
  button: string;
  autoFocus?: boolean;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const submit = (value: string) =>
    startTransition(async () => {
      setError(null);
      const result = await send(value);
      if (result.ok) return onDone();
      setCode('');
      setError(result.error.fieldErrors?.code?.[0] ?? result.error.message);
    });

  return (
    <form
      className="flex w-full flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isPending) submit(code);
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="two-step-code">6-digit code</Label>
        <Input
          id="two-step-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus={autoFocus}
          required
          maxLength={7}
          className="h-12 text-center text-xl tracking-[0.3em] tabular-nums"
          value={code}
          readOnly={isPending}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(digits);
            if (digits.length === 6 && !isPending) submit(digits);
          }}
        />
      </div>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <ActionButton
        type="submit"
        size="lg"
        disabled={isPending}
        reason={code.length < 6 && 'Enter all 6 digits'}
      >
        {isPending ? 'Checking\u2026' : button}
      </ActionButton>
    </form>
  );
}

/** After the password, for someone who has an authenticator app set up. */
export function TwoStepCode({ next }: { next: string }) {
  const router = useRouter();
  return (
    <CodeForm
      autoFocus
      button="Continue"
      send={(code) => enterTwoStepCodeAction({ code })}
      onDone={() => {
        announceNavigation();
        router.replace(next);
        router.refresh();
      }}
    />
  );
}

const SETUP_STEPS = ['Get your phone ready', 'Scan and type the code'];

/** Scan, then type the first code. `next` is set where setup is part of signing in. */
export function TwoStepSetup({ next, onDone }: { next?: string; onDone?: () => void }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ factorId: string; qrCode: string; secret: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!setup) {
    return (
      <div className="flex flex-col gap-4">
        <FormSteps steps={SETUP_STEPS} current={1} />
        <Button
          type="button"
          size="lg"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const result = await startTwoStepAction();
              if (result.ok) setSetup(result.data);
              else setError(result.error.message);
            })
          }
        >
          <Smartphone aria-hidden /> Set up my phone
        </Button>
        {error && (
          <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <FormSteps steps={SETUP_STEPS} current={2} />
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
        <li>
          Open an authenticator app on your phone, such as Google Authenticator, Microsoft
          Authenticator or Apple Passwords.
        </li>
        <li>Add an account by scanning this code.</li>
        <li>Type the 6 digits the app shows.</li>
      </ol>
      {/* White whatever the theme: phones can’t read a light code on a dark card. */}
      <div className="self-center rounded-xl border bg-white p-3" data-sensitive>
        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, made for this person */}
        <img src={setup.qrCode} alt="Code to scan with your app" className="size-44" />
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-primary">Can’t scan it?</summary>
        <p className="mt-2 text-muted-foreground">Type this key into the app instead:</p>
        <code
          aria-label="Setup key"
          data-sensitive
          className="mt-1 block rounded-md bg-muted p-2 break-all select-all"
        >
          {setup.secret}
        </code>
      </details>
      <CodeForm
        button="Turn on"
        send={(code) => confirmTwoStepAction({ factorId: setup.factorId, code })}
        onDone={() => {
          setSetup(null);
          onDone?.();
          if (next) {
            announceNavigation();
            router.replace(next);
          }
          router.refresh();
        }}
      />
    </div>
  );
}

/** On Profile and password: turn it on, add a spare device, or take one off. */
export function TwoStepSettings({
  devices,
  required,
}: {
  devices: { id: string; name: string }[];
  /** True for a platform owner, whose last device can’t come off. */
  required: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<'add' | string | null>(null);
  const on = devices.length > 0;

  return (
    <section
      aria-labelledby="two-step-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="two-step-heading" className="flex items-center gap-2 text-base font-semibold">
            Two-step sign-in
            {on && (
              <span className="inline-flex items-center gap-1 text-sm font-medium text-notice-success-icon">
                <ShieldCheck aria-hidden className="size-4" /> On
              </span>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {on
              ? 'You enter a code from your phone when you sign in. Not again while you stay signed in on that device.'
              : 'Add a code from your phone when you sign in, so a stolen password is not enough. You won’t be asked again while you stay signed in.'}
          </p>
        </div>
        {open !== 'add' && (
          <Button type="button" variant="outline" onClick={() => setOpen('add')}>
            <Smartphone aria-hidden /> {on ? 'Add a spare device' : 'Turn on'}
          </Button>
        )}
      </div>

      {devices.length > 0 && (
        <ul className="flex flex-col divide-y rounded-lg border">
          {devices.map((device) => (
            <li key={device.id} className="flex flex-col gap-4 p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium">{device.name}</span>
                {!(required && devices.length === 1) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={open === device.id ? 'Cancel' : `Remove ${device.name}`}
                    onClick={() => setOpen(open === device.id ? null : device.id)}
                  >
                    {open === device.id ? 'Cancel' : 'Remove'}
                  </Button>
                )}
              </div>
              {open === device.id && (
                <div className="max-w-xs">
                  <CodeForm
                    autoFocus
                    button={devices.length === 1 ? 'Turn off two-step sign-in' : 'Remove device'}
                    send={(code) => removeTwoStepAction({ factorId: device.id, code })}
                    onDone={() => {
                      setOpen(null);
                      router.refresh();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {devices.length === 1 && open !== 'add' && (
        <p className="text-sm text-muted-foreground">
          {required
            ? 'Add a spare device, so losing your phone doesn’t lock you out.'
            : 'If you lose your phone, a workspace admin can reset this for you.'}
        </p>
      )}
      {open === 'add' && (
        <div className="max-w-sm">
          <TwoStepSetup onDone={() => setOpen(null)} />
        </div>
      )}
    </section>
  );
}
