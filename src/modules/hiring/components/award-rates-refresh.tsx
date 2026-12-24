'use client';

import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { refreshAwardRatesAction } from '@/modules/hiring/actions';

/** Reads the award's current rates now, instead of waiting for the daily check (ADR-140). */
export function AwardRatesRefresh({
  employeeId,
  hasRates,
}: {
  employeeId: string;
  hasRates: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const refresh = () =>
    startTransition(async () => {
      setError(null);
      const result = await refreshAwardRatesAction({ id: employeeId });
      if (!result.ok) setError(result.error.message);
      else router.refresh();
    });

  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button type="button" variant="outline" size="sm" disabled={isPending} onClick={refresh}>
        <RefreshCw aria-hidden className={isPending ? 'animate-spin' : undefined} />
        {hasRates ? 'Check award rates again' : 'Look up award rates'}
      </Button>
      {error && (
        <Notice tone="error" role="alert" onDismiss={() => setError(null)}>
          {error}
        </Notice>
      )}
    </div>
  );
}
