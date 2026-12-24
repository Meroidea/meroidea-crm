import { Notice } from '@/components/ui/notice';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { getAwardLevelChoice } from '@/modules/hiring/award-level-service';
import { moveForAge } from '@/modules/hiring/award-in-force';
import { employeeKindOfLabel } from '@/modules/hiring/award-rates';
import { AwardLevelForm } from '@/modules/hiring/components/award-level-form';
import { AwardRateTable } from '@/modules/hiring/components/award-rate-table';
import { AwardRatesRefresh } from '@/modules/hiring/components/award-rates-refresh';
import { RateHistory } from '@/modules/hiring/components/rate-history';
import { ChangePayConditions } from '@/modules/hiring/components/pay-change-tools';
import { checkOffer, EMPLOYMENT_TYPE_LABELS, isBelowMinimum } from '@/modules/hiring/compliance';
import { getEarliestPayChange } from '@/modules/hiring/pay-change-service';
import { agreementOn, upcomingCycles } from '@/modules/hiring/pay-changes';
import { getPayPeriod, listStaffPositions } from '@/modules/hiring/profile-queries';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { type TenantContext } from '@/server/context';
import { awardCheckedOn, isFairWorkConfigured, listClassifications } from '@/server/fair-work';

import { Warnings } from './parts';
import { PayChangeLog, PendingPayChange } from './pay-changes';

const PAY_PERIOD: Record<number, string> = { 7: 'Weekly', 14: 'Fortnightly' };

/** On a junior rate that has to change now, where only a person can say what comes next. */
async function outgrown(
  employee: EmployeeDetail,
  label: string | null,
  awardCode: string | null,
  today: string,
): Promise<boolean> {
  if (!label || !awardCode || employeeKindOfLabel(label) !== 'junior') return false;
  const workingSince = employee.contracts
    .filter((item) => item.status === 'accepted')
    .map((item) => item.startDate)
    .sort()[0];
  if (!workingSince) return false;
  const levels = await listClassifications(awardCode, today).catch(() => null);
  if (!levels) return false;
  return (
    moveForAge(
      { ref: '', label, kind: 'junior' },
      levels,
      { dateOfBirth: employee.dateOfBirth, workingSince },
      today,
    ).to === 'ask'
  );
}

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
  const rates = employee.ratesNow;
  const awardNow = rates?.schedule?.minimumHourly ?? null;
  const salaried = contract?.payBasis === 'annual';
  const today = zonedToday(ctx.tenant.timezone);
  const needsLevel =
    contract?.status === 'accepted' &&
    employee.status !== 'ended' &&
    !contractor &&
    ctx.tenant.country === 'AU' &&
    isFairWorkConfigured() &&
    (!rates?.classificationRef ||
      (await outgrown(employee, rates.classification, rates.awardCode, today)));
  const checkedOn = rates?.awardCode ? await awardCheckedOn(rates.awardCode) : null;
  const levelChoice = needsLevel ? await getAwardLevelChoice(ctx, employee.id) : null;
  const payWarnings = contract
    ? [
        ...(!rates?.raised &&
        isBelowMinimum({ ...contract, minimumAnnual: contract.rateSchedule?.baseAnnual })
          ? [
              `The ${contract.payBasis === 'hourly' ? 'hourly rate' : 'salary'} is less than the minimum recorded for their classification (${formatMoney(contract.minimumRate, contract.currency)} an hour).${contract.belowMinimumReason ? ` Reason recorded: ${contract.belowMinimumReason}.` : ''}`,
            ]
          : []),
        // The award may have moved since the contract was agreed: compare with the latest read.
        ...(awardNow &&
        salaried &&
        awardNow !== contract.minimumRate &&
        isBelowMinimum({ ...contract, minimumRate: awardNow })
          ? [
              `The award minimum is now ${formatMoney(awardNow, contract.currency)} an hour (read ${formatCalendarDate(rates?.schedule?.fetchedOn)}), which is more than the agreed salary. Change their pay conditions so the salary covers at least the award.`,
            ]
          : []),
        ...checkOffer(ctx.tenant.country, {
          ...contract,
          payRate: rates?.payRate ?? contract.payRate,
          // A later read of the award counts as the minimum having been checked.
          minimumRate: contract.minimumRate ?? awardNow,
          minimumIncludesCasualLoading:
            contract.employmentType === 'casual' && Boolean(rates?.schedule?.minimumHourly),
        }).warnings,
      ]
    : [];

  const open = employee.contracts.some(
    (item) => item.supersedesId && (item.status === 'draft' || item.status === 'sent'),
  );
  const canChange = employee.status === 'active' && contract?.status === 'accepted' && !open;
  const earliest = canChange ? await getEarliestPayChange(ctx, employee.id) : null;
  // A change already signed for a later day is what the next one follows on from.
  const latest = agreementOn(employee.contracts, '9999-12-31');
  // The latest agreement is the one in force unless another is signed for a later day.
  const inForce = latest?.id === contract?.id ? rates : null;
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
      {levelChoice && <AwardLevelForm employeeId={employee.id} choice={levelChoice} />}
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
              payRate: inForce?.payRate ?? latest.terms.payRate,
              awardCode: inForce?.awardCode ?? latest.terms.awardCode ?? '',
              awardName: inForce?.awardName ?? latest.terms.awardName ?? '',
              classification: inForce?.classification ?? latest.terms.classification ?? '',
              classificationRef: inForce?.classificationRef ?? latest.classificationRef ?? '',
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
                    ['Industry award', rates?.awardName ?? rates?.awardCode ?? 'None recorded'],
                    ['Classification', rates?.classification ?? '—'],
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
            {contractor ? 'Agreed fee' : rates?.raised ? 'Pay rate now' : 'Agreed rate'}
          </p>
          <div className="px-4 py-4">
            <p>
              <span className="text-3xl font-semibold tracking-tight tabular-nums">
                {formatMoney(rates?.payRate ?? contract.payRate, contract.currency)}
              </span>{' '}
              <span className="text-muted-foreground">
                {contract.payBasis === 'hourly' ? '/ hour' : '/ year'}
              </span>
            </p>
            {rates?.raised && (
              <p className="mt-1 text-xs text-muted-foreground">
                The contract says {formatMoney(contract.payRate, contract.currency)}. The award’s
                minimum is now higher, so the roster and payroll use the award rate.
              </p>
            )}
          </div>
        </div>
        {!contractor && (
          <div className="rounded-xl border">
            <p className="border-b bg-muted/50 px-4 py-2.5 text-sm font-medium">
              Minimum for the classification
            </p>
            <div className="px-4 py-4">
              {awardNow || contract.minimumRate ? (
                <>
                  <p>
                    <span className="text-3xl font-semibold tracking-tight tabular-nums">
                      {formatMoney(awardNow ?? contract.minimumRate!, contract.currency)}
                    </span>{' '}
                    <span className="text-muted-foreground">/ hour</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {awardNow
                      ? `From the Fair Work pay database, last checked ${formatCalendarDate(checkedOn ?? rates?.schedule?.fetchedOn)}.`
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
      {!contractor && rates?.classificationRef && (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">Award rates</p>
            <AwardRatesRefresh employeeId={employee.id} hasRates={Boolean(rates.schedule)} />
          </div>
          {rates.schedule ? (
            <AwardRateTable schedule={rates.schedule} currency={contract.currency} />
          ) : (
            <p className="text-sm text-muted-foreground">
              The award’s penalty rates and allowances have not been read yet. Meroidea checks every
              morning, or you can look them up now.
            </p>
          )}
          <RateHistory history={rates.history} currency={contract.currency} />
        </div>
      )}
      <PayChangeLog ctx={ctx} employee={employee} today={today} />
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">No contract has been created for this person.</p>
  );
}
