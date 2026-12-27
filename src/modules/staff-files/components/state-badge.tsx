import { AlertTriangle, CalendarClock, Clock, History, ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import type { StaffDocumentState } from '@/modules/staff-files/catalog';

const LOOK = {
  expired: {
    icon: AlertTriangle,
    className: 'border-transparent bg-destructive/10 text-destructive-text',
  },
  soon: { icon: CalendarClock, className: 'border-warning-border bg-warning text-warning-text' },
  to_check: { icon: Clock, className: 'border-transparent bg-accent text-accent-foreground' },
  no_expiry: { icon: CalendarClock, className: 'border-border text-muted-foreground' },
  replaced: { icon: History, className: 'border-transparent bg-muted text-muted-foreground' },
  ok: { icon: ShieldCheck, className: 'border-transparent bg-primary/10 text-positive-text' },
} as const;

function words(state: StaffDocumentState): string {
  switch (state.kind) {
    case 'expired':
      return `Expired ${state.days} ${state.days === 1 ? 'day' : 'days'} ago`;
    case 'soon':
      return state.days === 0
        ? 'Expires today'
        : `Expires in ${state.days} ${state.days === 1 ? 'day' : 'days'}`;
    case 'to_check':
      return 'To check';
    case 'no_expiry':
      return 'No expiry date';
    case 'replaced':
      return 'Replaced';
    default:
      return 'Current';
  }
}

/** Always words and an icon; the colour only helps. */
export function StaffDocumentBadge({ state }: { state: StaffDocumentState }) {
  const { icon: Icon, className } = LOOK[state.kind];
  return (
    <Badge variant="outline" className={className}>
      <Icon aria-hidden /> {words(state)}
    </Badge>
  );
}
