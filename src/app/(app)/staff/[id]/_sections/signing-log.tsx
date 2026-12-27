import { formatDateTime } from '@/lib/format';
import type { ContractStatus, ContractSummary } from '@/modules/hiring/types';
import type { TenantContext } from '@/server/context';

export const CONTRACT_STATUS: Record<ContractStatus, string> = {
  draft: 'Draft, not sent',
  sent: 'Awaiting acceptance',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

/** What happened to a contract, in order. Only what was recorded at the time is listed. */
export function SigningLog({ ctx, contract }: { ctx: TenantContext; contract: ContractSummary }) {
  const events: [string, Date][] = [
    [
      contract.createdByName ? `Created by ${contract.createdByName}` : 'Created',
      contract.createdAt,
    ],
  ];
  if (contract.employerSignedAt) {
    events.push([
      `Signed for the business by ${contract.employerSignedName ?? 'an admin'}${contract.employerSignedIp ? ` from IP address ${contract.employerSignedIp}` : ''}`,
      contract.employerSignedAt,
    ]);
  }
  if (contract.sentAt) {
    events.push([contract.sentByName ? `Sent by ${contract.sentByName}` : 'Sent', contract.sentAt]);
  }
  if (contract.viewedAt) events.push(['First opened by the staff member', contract.viewedAt]);
  if (contract.acceptedAt) {
    events.push([
      `${contract.supersedesId ? 'Signed' : 'Accepted'} by ${contract.acceptedName ?? 'the staff member'}${contract.acceptedIp ? ` from IP address ${contract.acceptedIp}` : ''}`,
      contract.acceptedAt,
    ]);
  }
  if (contract.declinedAt) events.push(['Declined by the staff member', contract.declinedAt]);
  return (
    <ol className="border-l-2 pl-4 text-sm">
      {events
        .sort((a, b) => a[1].getTime() - b[1].getTime())
        .map(([what, when]) => (
          <li key={what} className="relative py-1.5">
            <span
              aria-hidden
              className="absolute top-3 -left-[1.3rem] size-2 rounded-full bg-primary"
            />
            <span className="font-medium wrap-anywhere">{what}</span>
            <span className="block text-xs text-muted-foreground">{formatDateTime(ctx, when)}</span>
          </li>
        ))}
    </ol>
  );
}
