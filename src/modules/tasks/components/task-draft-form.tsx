'use client';

import { Check, ListTodo } from 'lucide-react';
import { useId, useState, useTransition } from 'react';

import { FormActions } from '@/components/forms/form-actions';
import { NativeSelect } from '@/components/forms/native-select';
import { ActionButton } from '@/components/ui/action-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import type { ActionResult } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { createTaskAction } from '@/modules/tasks/actions';
import {
  TASK_PRIORITIES,
  TASK_TYPE_LABELS,
  TASK_TYPES,
  type TaskFormValues,
} from '@/modules/tasks/schemas';

export type TaskDraft = {
  title: string;
  /** YYYY-MM-DD, or null for no due date. */
  dueDate: string | null;
  type?: (typeof TASK_TYPES)[number];
  priority?: (typeof TASK_PRIORITIES)[number];
  /** Null means the person filling it in. */
  assignedTo?: string | null;
};

const PRIORITY_LABELS: Record<(typeof TASK_PRIORITIES)[number], string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
};

/**
 * A task filled in for the person to check (ADR-115): from MeroAI, a thread summary or the
 * command bar. Nothing is saved until they press the button, and then only through the tasks
 * module's own action (or a caller's, such as MeroAI's approval), which checks permission, scope
 * and assignment again as if they had typed it all themselves.
 */
export function TaskDraftForm({
  draft,
  contactId,
  opportunityId,
  linkedTo,
  assignees,
  currentUserId,
  save,
  onSaved,
  onCancel,
  submitLabel = 'Create task',
  autoFocus = false,
  className,
}: {
  draft: TaskDraft;
  contactId?: string | null;
  opportunityId?: string | null;
  /** What the task will be linked to, in words ("Ana Lee", "Kitchen refit"). */
  linkedTo?: string | null;
  /** Who it may be given to; absent or one entry: it goes to the person filling it in. */
  assignees?: { value: string; label: string }[];
  currentUserId: string;
  /** Saves the checked values; by default the tasks module's own action. */
  save?: (values: TaskFormValues) => Promise<ActionResult<{ id: string }>>;
  onSaved?: (id: string) => void;
  onCancel?: () => void;
  submitLabel?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const [title, setTitle] = useState(draft.title);
  const [dueDate, setDueDate] = useState(draft.dueDate ?? '');
  const [type, setType] = useState(draft.type ?? 'follow_up');
  const [priority, setPriority] = useState(draft.priority ?? 'normal');
  const [assignedTo, setAssignedTo] = useState(draft.assignedTo ?? currentUserId);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const canAssign = Boolean(assignees && assignees.length > 1);
  const id = useId();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const values: TaskFormValues = {
        title,
        dueDate,
        type,
        priority,
        assignedTo: canAssign ? assignedTo : '',
        ...(contactId ? { contactId } : {}),
        ...(opportunityId ? { opportunityId } : {}),
      };
      const result = await (save ?? createTaskAction)(values);
      if (!result.ok) {
        setError(
          result.error.fieldErrors?.title?.[0] ??
            result.error.fieldErrors?.dueDate?.[0] ??
            result.error.fieldErrors?.assignedTo?.[0] ??
            result.error.message,
        );
        return;
      }
      setSaved(true);
      onSaved?.(result.data.id);
    });

  if (saved) {
    return (
      <p className={cn('flex items-center gap-1.5 text-sm text-muted-foreground', className)}>
        <Check aria-hidden className="text-success-text size-4" /> Task created: {title}
      </p>
    );
  }

  const field = 'flex min-w-0 flex-col gap-1';
  return (
    <form
      className={cn('flex flex-col gap-3', className)}
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim()) submit();
      }}
    >
      <div className={field}>
        <Label htmlFor={`${id}-title`} className="text-xs">
          Task
        </Label>
        <Input
          id={`${id}-title`}
          value={title}
          maxLength={200}
          autoFocus={autoFocus}
          onChange={(event) => setTitle(event.target.value)}
          disabled={pending}
        />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className={field}>
          <Label htmlFor={`${id}-due`} className="text-xs">
            Due
          </Label>
          <Input
            type="date"
            id={`${id}-due`}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="h-8"
            disabled={pending}
          />
        </div>
        <div className={field}>
          <Label htmlFor={`${id}-type`} className="text-xs">
            Type
          </Label>
          <NativeSelect
            id={`${id}-type`}
            value={type}
            onChange={(event) => setType(event.target.value as typeof type)}
            className="h-8"
            disabled={pending}
          >
            {TASK_TYPES.map((option) => (
              <option key={option} value={option}>
                {TASK_TYPE_LABELS[option]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className={field}>
          <Label htmlFor={`${id}-priority`} className="text-xs">
            Priority
          </Label>
          <NativeSelect
            id={`${id}-priority`}
            value={priority}
            onChange={(event) => setPriority(event.target.value as typeof priority)}
            className="h-8"
            disabled={pending}
          >
            {TASK_PRIORITIES.map((option) => (
              <option key={option} value={option}>
                {PRIORITY_LABELS[option]}
              </option>
            ))}
          </NativeSelect>
        </div>
        {canAssign && (
          <div className={field}>
            <Label htmlFor={`${id}-assignee`} className="text-xs">
              Assigned to
            </Label>
            <NativeSelect
              id={`${id}-assignee`}
              value={assignedTo}
              onChange={(event) => setAssignedTo(event.target.value)}
              className="h-8"
              disabled={pending}
            >
              {assignees!.map((assignee) => (
                <option key={assignee.value} value={assignee.value}>
                  {assignee.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
      </div>
      {linkedTo && <p className="text-xs text-muted-foreground">Linked to {linkedTo}</p>}
      {error && (
        <Notice tone="error" role="alert" size="sm" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
      <FormActions>
        <ActionButton
          type="submit"
          size="sm"
          disabled={pending}
          reason={!title.trim() && 'Say what needs doing first'}
        >
          <ListTodo aria-hidden /> {pending ? 'Saving…' : submitLabel}
        </ActionButton>
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
        )}
      </FormActions>
    </form>
  );
}
