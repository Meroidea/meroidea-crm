'use client';

import { CheckCircle2, Circle, EyeOff, Rocket } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { setSetupChecklistHiddenAction } from '@/modules/settings/actions';
import type { SetupStep } from '@/modules/settings/setup';

/** The admin's first screen (milestone 5): what is left to set up, each step one click away. */
export function SetupChecklist({
  steps,
  businessName,
}: {
  steps: SetupStep[];
  businessName: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const done = steps.filter((step) => step.done).length;

  return (
    <Card className="overflow-hidden border-primary/20">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <div className="space-y-1.5">
          <CardTitle className="flex items-center gap-2">
            <Rocket aria-hidden className="size-4 text-primary" /> Set up {businessName}
          </CardTitle>
          <CardDescription>
            {done} of {steps.length} done. Only admins see this.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              const result = await setSetupChecklistHiddenAction({ hidden: true });
              if (result.ok) router.refresh();
            })
          }
        >
          <EyeOff aria-hidden /> Hide
        </Button>
      </CardHeader>
      <CardContent>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={done}
          className="mb-3 h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${(done / steps.length) * 100}%` }}
          />
        </div>
        <ol className="grid gap-2 sm:grid-cols-2">
          {steps.map((step) => (
            <li key={step.key}>
              <Link
                href={step.href}
                className="flex h-full items-start gap-2.5 rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors hover:border-primary/40"
              >
                {step.done ? (
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                ) : (
                  <Circle aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="flex flex-col gap-0.5">
                  <span
                    className={step.done ? 'text-muted-foreground line-through' : 'font-medium'}
                  >
                    {step.label}
                    <span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span>
                  </span>
                  {!step.done && (
                    <span className="text-xs text-muted-foreground">{step.detail}</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
