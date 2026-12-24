import { Notice } from '@/components/ui/notice';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { AwardRateTable } from '@/modules/hiring/components/award-rate-table';
import { AwardRatesRefresh } from '@/modules/hiring/components/award-rates-refresh';
import { ChangePayConditions } from '@/modules/hiring/components/pay-change-tools';
import { checkOffer, EMPLOYMENT_TYPE_LABELS, isBelowMinimum } from '@/modules/hiring/compliance';
import { getEarliestPayChange } from '@/modules/hiring/pay-change-service';
import { agreementOn, upcomingCycles } from '@/modules/hiring/pay-changes';
import { getPayPeriod, listStaffPositions } from '@/modules/hiring/profile-queries';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { type TenantContext } from '@/server/context';
import { isFairWorkConfigured } from '@/server/fair-work';

import { Warnings } from './parts';
import { PayChangeLog, PendingPayChange } from './pay-changes';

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
        ...(isBelowMinimum({ ...contract, minimumAnnual: contract.rateSchedule?.baseAnnual })
          ? [
              `The ${contract.payBasis === 'hourly' ? 'hourly rate' : 'salary'} is less than the minimum recorded for their classification (${formatMoney(contract.minimumRate, contract.currency)} an hour).${contract.belowMinimumReason ? ` Reason recorded: ${contract.belowMinimumReason}.` : ''}`,
            ]
          : []),
        // The award may have moved since the contract was agreed: compare with the latest read.
        ...(awardNow &&
        awardNow !== contract.minimumRate &&
        isBelowMinimum({ ...contract, minimumRate: awardNow })
          ? [
              `The award minimum is now ${formatMoney(awardNow, contract.currency)} an hour (read ${formatCalendarDate(contract.rateSchedule?.fetchedOn)}), which is more than the agreed ${contract.payBasis === 'hourly' ? 'rate' : 'salary'}. Pay at least the award rate, and change their pay conditions if the terms need to change.`,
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

  const today = zonedToday(ctx.tenant.timezone);
  const open = employee.contracts.some(
    (item) => item.supersedesId && (item.status === 'draft' || item.status === 'sent'),
  );
  const canChange = employee.status === 'active' && contract?.status === 'accepted' && !open;
  const earliest = canChange ? await getEarliestPayChange(ctx, employee.id) : null;
  // A change already signed for a later day is what the next one follows on from.
  const latest = agreementOn(employee.contracts, '9999-12-31');
  const next = employee.contracts
    .filter((item) => item.supersedesId && item.status === 'accepted' && item.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];

  return contract ? (
    <div className="flex flex-col gap-5">
      <h2 className="text-lg font-semibold">Current pay conditions</h2>
      <Warnings title="Warnings" items={payWarnings} />
      {next && (
        <Notice tone="info" title={`New conditions start on ${formatCalendarDate(next.startDate)}`}>
          Both of you have signed. The conditions below apply until then.
        </Notice>
      )}
      <PendingPayChange ctx={ctx} employee={employee} today={today} />
      {earliest && latest && (
        <ChangePayConditions
          currency={latest.terms.currency}
          fairWorkConnected={isFairWorkConfigured()}
          change={{
            employeeId: employee.id,
            contractor: latest.employmentType === 'contractor',
            earliest,
            cycles: payPeriod ? upcomingCycles(payPeriod, earliest) : [],
            dateOfBirth: employee.dateOfBirth,
            workingSince:
              employee.contracts
                .filter((item) => item.status === 'accepted')
                .map((item) => item.startDate)
                .sort()[0] ?? earliest,
            current: {
              firstName: employee.firstName,
              lastName: employee.lastName,
              email: employee.email,
              employmentType: latest.terms.employmentType,
              positionTitle: latest.terms.positionTitle,
              endDate: latest.terms.endDate ?? '',
              hoursPerWeek: latest.terms.hoursPerWeek ?? '',
              payBasis: latest.terms.payBasis,
              payRate: latest.terms.payRate,
              awardCode: latest.terms.awardCode ?? '',
              awardName: latest.terms.awardName ?? '',
              classification: latest.terms.classification ?? '',
              classificationRef: latest.classificationRef ?? '',
              minimumRate: latest.minimumRate ?? '',
              belowMinimumReason: latest.belowMinimumReason ?? '',
              contractorAbn: latest.contractorAbn ?? '',
            },
          }}
        />
      )}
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
      <PayChangeLog ctx={ctx} employee={employee} today={today} />
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">No contract has been created for this person.</p>
  );
}
