import { ArrowDown, ArrowUp } from 'lucide-react';

import { Card, CardContent } from '@/components/ui/card';
import { describeChange } from '@/lib/analytics-range';

/** One headline number and how it moved since the period before, in words as well as an arrow. */
export function StatTile({
  label,
  value,
  current,
  previous,
  before,
  note,
}: {
  label: string;
  /** As shown. */
  value: string;
  current: number;
  /** Null when there is nothing to compare with. */
  previous: number | null;
  before: string;
  note?: string;
}) {
  const change = describeChange(current, previous, before);
  return (
    <Card className="gap-0">
      <CardContent className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tracking-tight text-primary">{value}</p>
        {change && (
          <p className="flex items-start gap-1 text-xs text-muted-foreground">
            {change.direction === 'up' && <ArrowUp aria-hidden className="mt-px size-3.5" />}
            {change.direction === 'down' && <ArrowDown aria-hidden className="mt-px size-3.5" />}
            {change.text}
          </p>
        )}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardContent>
    </Card>
  );
}
