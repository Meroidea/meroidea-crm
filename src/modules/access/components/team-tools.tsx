'use client';

import { Check, Copy, KeyRound, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { NativeSelect } from '@/components/forms/native-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import {
  inviteMemberAction,
  resetTwoStepAction,
  sendPasswordLinkAction,
  setMemberStatusAction,
} from '@/modules/access/actions';

type Role = { id: string; name: string; key: string };
export type Delivery = ({ emailed: true } | { emailed: false; link: string }) & { name: string };

/**
 * What happened to a password link. When email is not set up the link is shown once, for the
 * admin to pass on themselves; it is never stored or shown again.
 */
export function LinkResult({ delivery, onDone }: { delivery: Delivery; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Notice
      tone={delivery.emailed ? 'success' : 'warning'}
      role="status"
      title={delivery.emailed ? 'Password link emailed' : 'Pass this link on yourself'}
      action={
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          Done
        </Button>
      }
    >
      {delivery.emailed ? (
        <p>
          A link to choose a password has been emailed to <strong>{delivery.name}</strong>. It works
          once and expires soon.
        </p>
      ) : (
        <>
          <p>
            Email is not set up, so nothing was sent. Copy this link and give it to{' '}
            <strong>{delivery.name}</strong> yourself. It works once, expires soon, and will not be
            shown again.
          </p>
          <div className="mt-2 flex gap-2">
            <Input
              readOnly
              value={delivery.link}
              aria-label="Password link"
              className="bg-background"
              data-sensitive
            />
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(delivery.link);
                setCopied(true);
              }}
            >
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </>
      )}
    </Notice>
  );
}

/** Adds a person with a login. `employee` pre-fills and links a staff record. */
export function InviteMember({
  roles,
  employee,
}: {
  roles: Role[];
  employee?: { id: string; fullName: string; email: string | null };
}) {
  const router = useRouter();
  const defaultRole = roles.find((role) => role.key === 'member') ?? roles[0];
  const [open, setOpen] = useState(false);
  const [fullName, setFullName] = useState(employee?.fullName ?? '');
  const [email, setEmail] = useState(employee?.email ?? '');
  const [roleId, setRoleId] = useState(defaultRole?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [isPending, startTransition] = useTransition();

  if (delivery) {
    return (
      <LinkResult
        delivery={delivery}
        onDone={() => {
          setDelivery(null);
          setOpen(false);
          router.refresh();
        }}
      />
    );
  }

  if (!open) {
    return (
      <div>
        <Button
          type="button"
          variant={employee ? 'outline' : 'default'}
          onClick={() => setOpen(true)}
        >
          <UserPlus aria-hidden />
          {employee ? 'Give them a login' : 'Add a person'}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          setError(null);
          const result = await inviteMemberAction({
            fullName,
            email,
            roleId,
            ...(employee ? { employeeId: employee.id } : {}),
          });
          if (!result.ok) {
            return setError(
              Object.values(result.error.fieldErrors ?? {})[0]?.[0] ?? result.error.message,
            );
          }
          setDelivery({ ...result.data, name: fullName });
          if (!employee) {
            setFullName('');
            setEmail('');
          }
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-name">Full name</Label>
          <Input
            id="invite-name"
            required
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-email">Email</Label>
          <Input
            id="invite-email"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-role">Role</Label>
          <NativeSelect
            id="invite-role"
            value={roleId}
            onChange={(event) => setRoleId(event.target.value)}
          >
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        They get a one-time link to choose their own password. You never see or set it.
      </p>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <FormActions>
        <Button type="submit" disabled={isPending}>
          {isPending ? 'Adding…' : 'Add and send link'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </FormActions>
    </form>
  );
}

/** Per-person controls in the team list: a new password link, and switching the login off or on. */
export function MemberAccess({
  userId,
  name,
  status,
  isSelf,
  canResetTwoStep,
  onError,
  onDelivery,
}: {
  userId: string;
  name: string;
  status: 'invited' | 'active' | 'deactivated';
  isSelf: boolean;
  canResetTwoStep: boolean;
  onError: (message: string | null) => void;
  onDelivery: (delivery: Delivery) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status !== 'deactivated' && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              onError(null);
              const result = await sendPasswordLinkAction({ userId });
              if (!result.ok) return onError(result.error.message);
              onDelivery({ ...result.data, name });
            })
          }
        >
          <KeyRound aria-hidden />
          Password link
        </Button>
      )}
      {!isSelf && canResetTwoStep && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Reset two-step sign-in for ${name}`}
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              onError(null);
              const result = await resetTwoStepAction({ userId });
              if (!result.ok) onError(result.error.message);
              router.refresh();
            })
          }
        >
          Reset two-step
        </Button>
      )}
      {!isSelf && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              onError(null);
              const result = await setMemberStatusAction({
                userId,
                status: status === 'deactivated' ? 'active' : 'deactivated',
              });
              if (!result.ok) onError(result.error.message);
              router.refresh();
            })
          }
        >
          {status === 'deactivated' ? 'Reactivate' : 'Deactivate'}
        </Button>
      )}
    </div>
  );
}
