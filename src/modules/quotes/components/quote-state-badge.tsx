import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { QUOTE_STATE_LABELS, type QuoteState } from '@/modules/quotes/types';

export function QuoteStateBadge({ state }: { state: QuoteState }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        state === 'accepted' && 'border-transparent bg-primary/10 text-positive-text',
        state === 'sent' && 'border-transparent bg-accent text-accent-foreground',
        (state === 'declined' || state === 'withdrawn' || state === 'expired') &&
          'text-muted-foreground',
      )}
    >
      {QUOTE_STATE_LABELS[state]}
    </Badge>
  );
}
