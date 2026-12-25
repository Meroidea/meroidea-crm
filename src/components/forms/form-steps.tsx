import { Check } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * How far through a job someone is (ADR-145): "Step 2 of 3", what this step is, and a bar.
 * `current` counts from 1; one past the end means everything is done.
 */
export function FormSteps({
  steps,
  current,
  compact = false,
  className,
}: {
  steps: readonly string[];
  current: number;
  /** Leaves out the finished steps, where room is short. */
  compact?: boolean;
  className?: string;
}) {
  const done = current > steps.length;
  return (
    <div className={cn('flex w-full flex-col gap-2 text-left', className)} data-slot="form-steps">
      <p className="flex items-baseline justify-between gap-3 text-sm" role="status">
        <span className="font-medium">{done ? 'All done' : steps[current - 1]}</span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {done ? `${steps.length} of ${steps.length} steps` : `Step ${current} of ${steps.length}`}
        </span>
      </p>
      <ol className="flex gap-1.5" aria-hidden>
        {steps.map((step, index) => (
          <li
            key={step}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-primary/15"
            title={step}
          >
            <span
              className={cn(
                'block h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-out motion-reduce:transition-none',
                index < current ? 'scale-x-100' : 'scale-x-0',
              )}
            />
          </li>
        ))}
      </ol>
      {!compact && current > 1 && (
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          {steps.slice(0, current - 1).map((step) => (
            <span key={step} className="inline-flex items-center gap-1">
              <Check aria-hidden className="size-3 text-primary" /> {step}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
