'use client';

import { KeyRound, Smartphone } from 'lucide-react';
import { useState } from 'react';

import { NativeSelect } from '@/components/forms/native-select';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { resetTwoStepAction, sendPasswordLinkAction } from '@/modules/access/actions';
import { LinkResult, type Delivery } from '@/modules/access/components/team-tools';
import { changeMemberRoleAction } from '@/modules/settings/actions';

/** What a member of staff's login lets them do, and a link for them to choose a new password. */
export function StaffAccessTools({
  userId,
  name,
  roleId,
  roles,
  canSendLink,
  canResetTwoStep,
}: {
  userId: string;
  name: string;
  roleId: string;
  roles: { id: string; name: string }[];
  /** False while the login is switched off: a link would not let them in. */
  canSendLink: boolean;
  /** True for an Admin, when the person has two-step sign-in on. */
  canResetTwoStep: boolean;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [delivery, setDelivery] = useState<Delivery | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="staff-role">Access level</Label>
          <NativeSelect
            id="staff-role"
            className="w-full sm:w-52"
            value={roleId}
            disabled={isPending}
            onChange={(event) => {
              const next = event.target.value;
              run(() => changeMemberRoleAction({ userId, roleId: next }));
            }}
          >
            {roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        {canSendLink && (
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() =>
              run(
                () => sendPasswordLinkAction({ userId }),
                (result) => setDelivery({ ...result, name }),
              )
            }
          >
            <KeyRound aria-hidden /> Send password reset link
          </Button>
        )}
        {canResetTwoStep && (
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => run(() => resetTwoStepAction({ userId }))}
          >
            <Smartphone aria-hidden /> Reset two-step sign-in
          </Button>
        )}
      </div>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {delivery && <LinkResult delivery={delivery} onDone={() => setDelivery(null)} />}
    </div>
  );
}
