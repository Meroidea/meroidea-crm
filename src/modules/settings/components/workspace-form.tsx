'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MessageNotice } from '@/components/ui/notice';
import { failed, succeeded, type NoticeMessage } from '@/lib/notice-message';
import { updateWorkspaceAction } from '@/modules/settings/actions';

type Workspace = { timezone: string; currency: string; country: string };

export function WorkspaceForm({ initial }: { initial: Workspace }) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [message, setMessage] = useState<NoticeMessage | null>(null);
  const [isPending, startTransition] = useTransition();
  const field = (key: keyof Workspace, label: string, hint?: string) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`ws-${key}`}>{label}</Label>
      <Input
        id={`ws-${key}`}
        value={values[key]}
        onChange={(event) => setValues({ ...values, [key]: event.target.value })}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <form
      className="grid max-w-2xl gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await updateWorkspaceAction(values);
          setMessage(result.ok ? succeeded('Saved.') : failed(result.error.message));
          if (result.ok) router.refresh();
        });
      }}
    >
      {field('timezone', 'Timezone', 'IANA name, e.g. Australia/Sydney. Dates and "today" use it.')}
      {field('currency', 'Default currency', '3-letter code, e.g. AUD')}
      {field('country', 'Country', '2-letter code, used to read local phone numbers')}
      <FormActions className="sm:col-span-2">
        <Button type="submit" disabled={isPending}>
          {isPending ? 'Saving…' : 'Save'}
        </Button>
        <MessageNotice message={message} onDismiss={() => setMessage(null)} />
      </FormActions>
    </form>
  );
}
