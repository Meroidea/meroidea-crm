import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/**
 * Where a form's buttons live (ADR-145), so thumbs learn one place: the main button is always
 * bottom right, Cancel sits to its left, and anything that deletes is alone at the far left.
 * `.form-actions` in globals.css does the placing, whatever order they are written in.
 * `sticky` keeps the bar in view at the foot of a long form.
 */
export function FormActions({
  sticky = false,
  className,
  ...props
}: ComponentProps<'div'> & { sticky?: boolean }) {
  return (
    <div
      data-slot="form-actions"
      data-sticky={sticky || undefined}
      className={cn('form-actions', className)}
      {...props}
    />
  );
}
