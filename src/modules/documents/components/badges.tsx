import { AlertTriangle } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { formatCalendarDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  DOCUMENT_STATUS_LABELS,
  expiryState,
  type DocumentStatus,
} from '@/modules/documents/formats';

const STATUS_STYLE: Record<DocumentStatus, string> = {
  pending: 'bg-muted text-muted-foreground',
  received: 'bg-accent text-accent-foreground',
  verified: 'bg-primary/10 text-positive-text',
  rejected: 'bg-destructive/10 text-destructive-text',
  waived: 'bg-muted text-muted-foreground line-through decoration-1',
};

export function StatusBadge({ status }: { status: DocumentStatus }) {
  return (
    <Badge variant="outline" className={cn('border-transparent', STATUS_STYLE[status])}>
      {DOCUMENT_STATUS_LABELS[status]}
    </Badge>
  );
}

export function ExpiryBadge({ expiresOn, today }: { expiresOn: string | null; today: string }) {
  const state = expiryState(expiresOn, today);
  if (state.kind === 'none') return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-warning-border bg-warning px-1.5 py-0.5 text-xs text-warning-text">
      <AlertTriangle aria-hidden className="size-3" />
      {state.kind === 'expired'
        ? `Expired ${formatCalendarDate(expiresOn)}`
        : state.days === 0
          ? 'Expires today'
          : `Expires in ${state.days} ${state.days === 1 ? 'day' : 'days'}`}
    </span>
  );
}
