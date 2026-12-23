import { formatCalendarDate, formatMoney } from '@/lib/format';
import { AwardRateTable } from '@/modules/hiring/components/award-rate-table';
import { AwardRatesRefresh } from '@/modules/hiring/components/award-rates-refresh';
import { checkOffer, EMPLOYMENT_TYPE_LABELS, isBelowMinimum } from '@/modules/hiring/compliance';
import { getPayPeriod, listStaffPositions } from '@/modules/hiring/profile-queries';
import type { EmployeeDetail } from '@/modules/hiring/types';
import type { TenantContext } from '@/server/context';

import { Warnings } from './parts';

const PAY_PERIOD: Record<number, string> = { 7: 'Weekly', 14: 'Fortnightly' };

export async function PaySection({
  ctx,
  employee,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
}) {
  const { contract } = employee;
  const contractor = contract?.employmentType === 'contractor';
  const [payPeriod, positions] = await Promise.all([
    getPayPeriod(ctx),
    listStaffPositions(ctx, employee.userId),
  ]);
  const awardNow = contract?.rateSchedule?.minimumHourly ?? null;
  const payWarnings = contract
    ? [
        ...(isBelowMinimum(contract)
          ? [
              `The ${contract.payBasis === 'hourly' ? 'hourly rate' : 'salary'} is less than the minimum recorded for their classification (${formatMoney(contract.minimumRate, contract.currency)} an hour).${contract.belowMinimumReason ? ` Reason recorded: ${contract.belowMinimumReason}.` : ''}`,
            ]
          : []),
        // The award may have moved since the contract was agreed: compare with the latest read.
        ...(awardNow &&
        awardNow !== contract.minimumRate &&
        isBelowMinimum({ ...contract, minimumRate: awardNow })
          ? [
              `The award minimum is now ${formatMoney(awardNow, contract.currency)} an hour (read ${formatCalendarDate(contract.rateSchedule?.fetchedOn)}), which is more than the agreed ${contract.payBasis === 'hourly' ? 'rate' : 'salary'}. Pay at least the award rate, and issue a new contract if the terms need to change.`,
            ]
          : []),
        ...checkOffer(ctx.tenant.country, {
          ...contract,
          // A later read of the award counts as the minimum having been checked.
          minimumRate: contract.minimumRate ?? awardNow,
          minimumIncludesCasualLoading:
            contract.employmentType === 'casual' && Boolean(contract.rateSchedule?.minimumHourly),
        }).warnings,
      ]
    : [];

  return contract ? (
    <div className="flex flex-col gap-5">
      <h2 className="text-lg font-semibold">Current pay conditions</h2>
      <Warnings title="Warnings" items={payWarnings} />
      <div className="grid overflow-hidden rounded-xl border sm:grid-cols-[14rem_1fr]">
        <div className="bg-primary p-5 text-primary-foreground">
          <p className="text-lg font-semibold">Employment details</p>
          <p className="mt-1 text-sm text-primary-foreground/80">
            From {formatCalendarDate(contract.startDate)} onwards
          </p>
        </div>
        <dl className="grid gap-x-6 gap-y-2 bg-muted/50 p-5 text-sm sm:grid-cols-[9rem_1fr]">
          {(
            [
              ['Position', contract.positionTitle],
              ...(positions?.length
                ? [['Roster positions', positions.map((item) => item.name).join(', ')]]
                : []),
              ['Employment type', EMPLOYMENT_TYPE_LABELS[contract.employmentType]],
              ...(contractor
                ? [['ABN', contract.contractorAbn ?? '—']]
                : [
                    ['Industry award', contract.awardName ?? contract.awardCode ?? 'None recorded'],
                    ['Classification', contract.classification ?? '—'],
                  ]),
              [
                'Hours',
                contract.hoursPerWeek
                  ? `${contract.hoursPerWeek} a week`
                  : contract.employmentType === 'casual'
                    ? 'As offered'
                    : '—',
              ],
              [
                'Pay period',
                contractor
                  ? 'By invoice'
                  : payPeriod
                    ? `${PAY_PERIOD[payPeriod.days] ?? `Every ${payPeriod.days} days`}, from the roster`
                    : 'Set by the first published roster',
              ],
            ] as [string, string][]
          ).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-medium text-primary">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border">
          <p className="border-b bg-muted/50 px-4 py-2.5 text-sm font-medium">
            {contractor ? 'Agreed fee' : 'Agreed rate'}
          </p>
          <p className="px-4 py-4">
            <span className="text-3xl font-semibold tracking-tight tabular-nums">
              {formatMoney(contract.payRate, contract.currency)}
            </span>{' '}
            <span className="text-muted-foreground">
              {contract.payBasis === 'hourly' ? '/ hour' : '/ year'}
            </span>
          </p>
        </div>
        {!contractor && (
          <div className="rounded-xl border">
            <p className="border-b bg-muted/50 px-4 py-2.5 text-sm font-medium">
              Minimum for the classification
            </p>
            <div className="px-4 py-4">
              {contract.minimumRate ? (
                <>
                  <p>
                    <span className="text-3xl font-semibold tracking-tight tabular-nums">
                      {formatMoney(contract.minimumRate, contract.currency)}
                    </span>{' '}
                    <span className="text-muted-foreground">/ hour</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {contract.rateSource === 'fair_work'
                      ? 'From the Fair Work pay database when the contract was created.'
                      : 'Entered by hand when the contract was created; not verified.'}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">Not checked for this contract.</p>
              )}
            </div>
          </div>
        )}
      </div>
      {!contractor && contract.awardCode && (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Award rates</p>
            <AwardRatesRefresh contractId={contract.id} hasRates={Boolean(contract.rateSchedule)} />
          </div>
          {contract.rateSchedule ? (
            <AwardRateTable schedule={contract.rateSchedule} currency={contract.currency} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {contract.classificationRef
                ? 'The award’s penalty rates and allowances have not been read for this contract yet.'
                : 'This contract’s classification was typed in rather than chosen from the pay database, so its award rates cannot be looked up.'}
            </p>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Pay conditions come from the contract. To change them, issue a new contract.
      </p>
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">No contract has been created for this person.</p>
  );
}
