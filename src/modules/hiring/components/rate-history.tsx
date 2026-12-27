import { formatCalendarDate, formatMoney } from '@/lib/format';
import type { RatesNow } from '@/modules/hiring/types';

const REASON: Record<RatesNow['history'][number]['reason'], string> = {
  first_read: 'First read from the award',
  award_change: 'The award’s rates changed',
  birthday: 'Moved up from a junior rate',
  confirmed: 'Award level confirmed',
};

/** When the award's rates changed for this person, newest first. Nothing until there is one. */
export function RateHistory({
  history,
  currency,
}: {
  history: RatesNow['history'];
  currency: string;
}) {
  if (history.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="font-medium">Award rate changes</p>
      <ul className="mt-1 divide-y rounded-lg border">
        {history.map((item, index) => (
          <li
            key={`${item.effectiveFrom}-${index}`}
            className="flex flex-wrap justify-between gap-x-4 px-3 py-2"
          >
            <span>
              From {formatCalendarDate(item.effectiveFrom)}
              <span className="block text-muted-foreground">{REASON[item.reason]}</span>
            </span>
            <span className="font-medium tabular-nums" data-sensitive>
              {item.minimumHourly ? `${formatMoney(item.minimumHourly, currency)} an hour` : '—'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
