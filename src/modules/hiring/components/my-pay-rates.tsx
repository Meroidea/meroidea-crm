import { formatCalendarDate, formatMoney } from '@/lib/format';
import type { MyPayRates } from '@/modules/hiring/award-level-service';
import { EMPLOYMENT_TYPE_LABELS } from '@/modules/hiring/compliance';

import { AwardRateTable } from './award-rate-table';
import { RateHistory } from './rate-history';

/** What a member of staff is paid and the award rates behind it, for them to read at any time. */
export function MyPayRatesCard({
  rates,
  businessName,
}: {
  rates: MyPayRates;
  businessName: string;
}) {
  const contractor = rates.employmentType === 'contractor';
  const facts: [string, string][] = [
    ['Position', rates.positionTitle],
    ['Employment type', EMPLOYMENT_TYPE_LABELS[rates.employmentType]],
    ...(rates.hoursPerWeek
      ? [['Hours', `${Number(rates.hoursPerWeek)} a week`] as [string, string]]
      : []),
    ...(contractor
      ? []
      : ([
          ['Award', rates.awardName ?? 'Not recorded yet'],
          ['Award level', rates.classification ?? 'Not recorded yet'],
        ] as [string, string][])),
    ['Since', formatCalendarDate(rates.startDate)],
  ];
  return (
    <section
      id="pay-rates"
      aria-labelledby="pay-rates-heading"
      className="flex scroll-mt-20 flex-col gap-4 rounded-xl border bg-card p-5"
    >
      <div>
        <h2 id="pay-rates-heading" className="text-base font-semibold">
          My pay rates
        </h2>
        <p className="text-sm text-muted-foreground">
          What {businessName} pays you before tax
          {contractor ? '' : ', and the award rates behind it'}.
        </p>
      </div>
      <div>
        <p data-sensitive>
          <span className="text-3xl font-semibold tracking-tight tabular-nums">
            {formatMoney(rates.payRate, rates.currency)}
          </span>{' '}
          <span className="text-muted-foreground">
            {rates.payBasis === 'hourly' ? 'for an ordinary hour' : 'a year'}
          </span>
        </p>
        {rates.raised && (
          <p className="mt-1 text-sm text-muted-foreground">
            Your contract says {formatMoney(rates.agreedRate, rates.currency)}. The award’s minimum
            is now higher, so you are paid the award rate.
          </p>
        )}
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="font-medium text-primary">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {rates.schedule && (
        <details className="rounded-lg border px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">
            Penalty rates, overtime and allowances
          </summary>
          <div className="mt-3 flex flex-col gap-4">
            <AwardRateTable schedule={rates.schedule} currency={rates.currency} />
          </div>
        </details>
      )}
      {!contractor && !rates.schedule && (
        <p className="text-sm text-muted-foreground">
          Your award rates aren’t set up yet. Ask your manager to confirm your award level.
        </p>
      )}
      <RateHistory history={rates.history} currency={rates.currency} />
    </section>
  );
}
