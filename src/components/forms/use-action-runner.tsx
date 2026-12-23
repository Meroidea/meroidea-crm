'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Notice } from '@/components/ui/notice';

type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string; fieldErrors?: Record<string, string[]> } };

/**
 * Runs a Server Action from a client form: shows its first field error or message, and on
 * success calls `after` and refreshes the page's server data.
 */
export function useActionRunner() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const run = <T,>(action: () => Promise<Result<T>>, after?: (data: T) => void) =>
    startTransition(async () => {
      setError(null);
      const result = await action();
      if (!result.ok) {
        setError(Object.values(result.error.fieldErrors ?? {})[0]?.[0] ?? result.error.message);
        return;
      }
      after?.(result.data);
      router.refresh();
    });
  return { run, error, isPending, setError };
}

export function ErrorNote({
  error,
  onDismiss,
  size,
}: {
  error: string | null;
  onDismiss?: () => void;
  /** `sm` inside a table row or beside a small button. */
  size?: 'default' | 'sm';
}) {
  return error ? (
    <Notice tone="error" role="alert" size={size} onDismiss={onDismiss}>
      {error}
    </Notice>
  ) : null;
}
