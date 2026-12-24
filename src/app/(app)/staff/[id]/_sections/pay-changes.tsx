import { Badge } from '@/components/ui/badge';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { ContractActions } from '@/modules/hiring/components/contract-actions';
import { ContractDocument } from '@/modules/hiring/components/contract-document';
import { SignPayChange } from '@/modules/hiring/components/pay-change-tools';
import { checkOffer } from '@/modules/hiring/compliance';
import { termChanges } from '@/modules/hiring/pay-changes';
import type { ContractSummary, EmployeeDetail } from '@/modules/hiring/types';
import type { TenantContext } from '@/server/context';

import { letterheadOf, PrintLink, signaturesOf } from './contract-page';
import { Nothing, Panel, Warnings } from './parts';
import { SigningLog } from './signing-log';

/** What a change does, one line for each condition that moves. */
function Changes({ change, all }: { change: ContractSummary; all: ContractSummary[] }) {
  const before = all.find((item) => item.id === change.supersedesId);
  if (!before) return null;
  return (
    <dl className="grid gap-y-2 text-sm">
      {termChanges(before.terms, change.terms).map(({ label, from, to }) => (
        <div key={label} className="grid gap-x-4 sm:grid-cols-[9rem_1fr]">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="wrap-anywhere" data-sensitive>
            <span className="text-muted-foreground">{from}</span> <span aria-hidden>→</span>
            <span className="sr-only">becomes</span> <span className="font-medium">{to}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The heading and signatures around a change's wording. */
const pageOf = (ctx: TenantContext, employee: EmployeeDetail) => (change: ContractSummary) => ({
  letterhead: letterheadOf(ctx),
  signatures: signaturesOf(ctx, change, `${employee.firstName} ${employee.lastName}`),
});

/** Where a change stands today, in words. */
function standing(change: ContractSummary, inForceId: string | undefined, today: string): string {
  switch (change.status) {
    case 'draft':
      return 'Waiting for your signature';
    case 'sent':
      return change.startDate < today ? 'Not signed in time' : 'Waiting for their signature';
    case 'declined':
      return 'Declined, never applied';
    case 'withdrawn':
      return 'Withdrawn, never applied';
    case 'accepted':
      if (change.id === inForceId) return 'In force';
      return change.startDate > today ? 'Signed, not started yet' : 'Replaced by a later change';
  }
}

export function PendingPayChange({
  ctx,
  employee,
  today,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  today: string;
}) {
  const { contracts, contract } = employee;
  const pending = contracts.find(
    (item) => item.supersedesId && (item.status === 'draft' || item.status === 'sent'),
  );
  if (!pending) return null;
  const late = pending.startDate < today;
  const page = pageOf(ctx, employee);
  const kindChanges = contract && contract.employmentType !== pending.employmentType;
  return (
    <section
      aria-labelledby="pending-change-title"
      className="flex flex-col gap-4 rounded-xl border p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="pending-change-title" className="font-semibold">
            Change from {formatCalendarDate(pending.startDate)}
          </h2>
          <p className="text-sm text-muted-foreground">
            It applies only once both of you have signed. Until then nothing changes.
          </p>
        </div>
        <Badge variant="outline">{standing(pending, contract?.id, today)}</Badge>
      </div>
      <Changes change={pending} all={contracts} />
      {pending.changeReason && (
        <p className="text-sm">
          <span className="text-muted-foreground">Reason:</span> {pending.changeReason}
        </p>
      )}
      {pending.status === 'draft' && (
        <Warnings
          title="Check before signing"
          items={[
            ...checkOffer(ctx.tenant.country, {
              ...pending.terms,
              startDate: pending.startDate,
              minimumRate: pending.minimumRate,
              belowMinimumReason: pending.belowMinimumReason,
              contractorAbn: pending.contractorAbn,
            }).warnings,
            ...(kindChanges && employee.employmentBasis
              ? [
                  'How they are reported for tax was set by hand. Check it under Payroll once this starts.',
                ]
              : []),
          ]}
        />
      )}
      {late ? (
        <Notice tone="warning" title="The start date has passed">
          Pay can’t be changed for days already gone. Drop this change and make a new one with a
          later date.
        </Notice>
      ) : (
        pending.status === 'sent' && (
          <p className="text-sm text-muted-foreground">
            {pending.viewedAt ? 'They have opened it.' : 'They have not opened it yet.'} The link
            expires {formatDateTime(ctx, pending.tokenExpiresAt)}.
          </p>
        )
      )}
      {pending.body && pending.status === 'sent' && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium underline-offset-4 hover:underline">
            Read the exact wording
          </summary>
          <div className="mt-3">
            <ContractDocument {...page(pending)} body={pending.body} />
          </div>
        </details>
      )}
      <SignPayChange
        contractId={pending.id}
        email={employee.email}
        draft={pending.status === 'draft'}
        canSign={!ctx.isSupport && !late}
        change={
          pending.changeData && {
            data: pending.changeData,
            details: pending.details ?? { fields: {}, clauses: [], extra: [] },
            letterhead: letterheadOf(ctx),
          }
        }
      />
      {pending.status === 'sent' && (
        <ContractActions
          contractId={pending.id}
          status={pending.status}
          email={employee.email}
          change
        />
      )}
    </section>
  );
}

export function PayChangeLog({
  ctx,
  employee,
  today,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  today: string;
}) {
  const { contracts, contract } = employee;
  const changes = contracts.filter((item) => item.supersedesId);
  const page = pageOf(ctx, employee);
  return (
    <Panel
      title="Pay condition changes"
      description="Every change made for this person. Signed ones can’t be edited or deleted."
    >
      {changes.length === 0 ? (
        <Nothing>No changes since they were hired.</Nothing>
      ) : (
        <ul className="divide-y rounded-xl border">
          {changes.map((change) => (
            <li key={change.id}>
              <details className="group">
                <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span className="font-medium">From {formatCalendarDate(change.startDate)}</span>
                  <Badge variant="outline">{standing(change, contract?.id, today)}</Badge>
                </summary>
                <div className="flex flex-col gap-4 border-t px-4 py-4">
                  <Changes change={change} all={contracts} />
                  {change.changeReason && (
                    <p className="text-sm">
                      <span className="text-muted-foreground">Reason:</span> {change.changeReason}
                    </p>
                  )}
                  <SigningLog ctx={ctx} contract={change} />
                  {change.body && (
                    <details>
                      <summary className="cursor-pointer text-sm font-medium underline-offset-4 hover:underline">
                        Exact wording
                      </summary>
                      <div className="mt-3 flex flex-col gap-3">
                        <PrintLink employeeId={employee.id} contractId={change.id} />
                        <ContractDocument {...page(change)} body={change.body} />
                      </div>
                    </details>
                  )}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
