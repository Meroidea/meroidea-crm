'use client';

import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

import { deleteAccountDataAction, deleteConversationAction } from '../actions';

/*
 * Deleting for good (ADR-108): a conversation when a customer asks to be erased, or everything a
 * disconnected account brought in. Managers only (`social.manage`); the server checks again.
 */

type Result = { ok: true } | { ok: false; error: { message: string } };

function DeleteForever({
  label,
  title,
  description,
  action,
  after,
}: {
  label: string;
  title: string;
  description: string;
  action: () => Promise<Result>;
  after: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="text-destructive-text"
        disabled={pending}
        onClick={() => setOpen(true)}
      >
        <Trash2 aria-hidden /> {pending ? 'Deleting…' : label}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive-text">
          {error}
        </p>
      )}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() =>
                start(async () => {
                  setError(null);
                  const result = await action();
                  if (!result.ok) return setError(result.error.message);
                  after();
                })
              }
            >
              Delete forever
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** In a conversation's details pane: erases it and goes back to the inbox. */
export function DeleteConversationButton({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  return (
    <DeleteForever
      label="Delete conversation"
      title="Delete this conversation forever?"
      description="Every message, private note, photo and file in it is deleted from Meroidea now. A ticket made from it stays. Messages already on Facebook, Instagram, TikTok or WhatsApp are not affected. This cannot be undone."
      action={() => deleteConversationAction({ conversationId })}
      after={() => router.push('/social')}
    />
  );
}

/** On Connected accounts, for an account already disconnected. */
export function DeleteAccountDataButton({
  accountId,
  name,
  conversations,
}: {
  accountId: string;
  name: string;
  conversations: number;
}) {
  const router = useRouter();
  return (
    <DeleteForever
      label="Delete its data"
      title={`Delete everything from “${name}”?`}
      description={`Its ${conversations} ${conversations === 1 ? 'conversation' : 'conversations'}, with every message, private note, photo and file, its message templates and the account itself are deleted from Meroidea now. Tickets made from them stay. This cannot be undone.`}
      action={() => deleteAccountDataAction({ accountId })}
      after={() => router.refresh()}
    />
  );
}
