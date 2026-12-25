'use client';

import { Trash2 } from 'lucide-react';
import { useState } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { ErrorNote, useActionRunner } from '@/components/forms/use-action-runner';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatDateTime } from '@/lib/format';
import { addStaffNoteAction, removeStaffNoteAction } from '@/modules/staff-files/actions';
import type { StaffNoteRow } from '@/modules/staff-files/queries';

export function StaffNotes({
  employeeId,
  notes,
  timezone,
}: {
  employeeId: string;
  notes: StaffNoteRow[];
  timezone: string;
}) {
  const { run, error, isPending, setError } = useActionRunner();
  const [body, setBody] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => addStaffNoteAction({ employeeId, body }),
            () => setBody(''),
          );
        }}
      >
        <Label htmlFor="staff-note">New note</Label>
        <Textarea
          id="staff-note"
          rows={3}
          maxLength={4000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          aria-describedby="staff-note-hint"
        />
        <p id="staff-note-hint" className="text-xs text-muted-foreground">
          Seen by people who manage staff, never by the person in the app. They may still have a
          legal right to ask for it, so keep it factual. A note can be removed but not edited.
        </p>
        <FormActions>
          <ActionButton
            type="submit"
            disabled={isPending}
            reason={!body.trim() && 'Write the note first'}
          >
            Add note
          </ActionButton>
        </FormActions>
      </form>
      <ErrorNote error={error} onDismiss={() => setError(null)} />
      {notes.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No notes yet. Write down anything the next manager should know.
        </p>
      ) : (
        <ol className="divide-y rounded-xl border">
          {notes.map((note) => (
            <li key={note.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {note.authorName ?? 'Someone who has left'}
                  </span>
                  , {formatDateTime({ tenant: { timezone } }, note.createdAt)}
                </p>
                {confirming === note.id ? (
                  <span className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={isPending}
                      onClick={() => run(() => removeStaffNoteAction({ id: note.id }))}
                    >
                      Remove note
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                      Keep
                    </Button>
                  </span>
                ) : (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove note from ${formatDateTime({ tenant: { timezone } }, note.createdAt)}`}
                    onClick={() => setConfirming(note.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </div>
              <p className="text-sm wrap-anywhere whitespace-pre-wrap" data-sensitive>
                {note.body}
              </p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
