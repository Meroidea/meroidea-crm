import { Check, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

/**
 * An empty screen teaches (ADR-145): what will live here, what to do next, and the button that
 * does it. `steps` spells out how to start when it takes more than one move.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  steps,
  action,
  clearHref,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  steps?: readonly string[];
  action?: ReactNode;
  /** Set when a search or filter hid everything: shows a button back to the whole list. */
  clearHref?: string | false;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl border bg-card text-primary shadow-raised">
        <Icon aria-hidden className="size-6" />
      </span>
      <p className="text-base font-medium">{title}</p>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">{description}</p>
      {steps && (
        <ul className="flex max-w-sm flex-col gap-1.5 text-left text-sm text-muted-foreground">
          {steps.map((step) => (
            <li key={step} className="flex items-start gap-2">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
              {step}
            </li>
          ))}
        </ul>
      )}
      {(action || clearHref) && (
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {clearHref && (
            <Button asChild variant="outline">
              <Link href={clearHref}>Clear search and filters</Link>
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}
