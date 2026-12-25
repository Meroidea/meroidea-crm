'use client';

import { Tooltip as TooltipPrimitive } from 'radix-ui';
import { useId, useState, type ComponentProps } from 'react';

import { Button } from '@/components/ui/button';
import { TooltipContent } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/**
 * A button that says what it is waiting for (ADR-145). While `reason` is set it can't be used,
 * but it can still be reached: hovering, tabbing to it or tapping it shows the reason, and in a
 * form's button bar the reason is always written beside it. Use `disabled` only for "busy".
 */
export function ActionButton({
  reason,
  disabled,
  onClick,
  className,
  ...props
}: ComponentProps<typeof Button> & { reason?: string | false | null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const waiting = Boolean(reason) && !disabled;

  return (
    <>
      <TooltipPrimitive.Provider delayDuration={100}>
        <TooltipPrimitive.Root open={waiting && open} onOpenChange={setOpen}>
          <TooltipPrimitive.Trigger asChild>
            <Button
              {...props}
              disabled={disabled}
              aria-disabled={waiting || undefined}
              aria-describedby={waiting ? id : props['aria-describedby']}
              className={cn(waiting && 'cursor-not-allowed opacity-50', className)}
              // Radix closes a tooltip on press; here a press is how a phone asks for it.
              onPointerDown={(event) => waiting && event.preventDefault()}
              onClick={(event) => {
                if (waiting) {
                  // Also stops the Enter key from sending the form through this button.
                  event.preventDefault();
                  setOpen(true);
                  return;
                }
                onClick?.(event);
              }}
            />
          </TooltipPrimitive.Trigger>
          {waiting && <TooltipContent aria-hidden>{reason}</TooltipContent>}
        </TooltipPrimitive.Root>
      </TooltipPrimitive.Provider>
      {waiting && (
        <span id={id} data-slot="button-reason" className="button-reason">
          {reason}
        </span>
      )}
    </>
  );
}
