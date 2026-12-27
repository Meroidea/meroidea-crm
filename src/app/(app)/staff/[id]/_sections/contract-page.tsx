import { Printer } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import type { Signature } from '@/modules/hiring/components/contract-document';
import type { ContractSummary, Letterhead } from '@/modules/hiring/types';
import type { TenantContext } from '@/server/context';

export const letterheadOf = (ctx: TenantContext): Letterhead => ({
  name: ctx.tenant.name,
  legalName: ctx.tenant.legalName,
  businessNumber: ctx.tenant.businessNumber,
  color: ctx.tenant.primaryColor,
});

/** Who has signed, or offered and accepted, one contract. */
export function signaturesOf(
  ctx: TenantContext,
  contract: ContractSummary,
  personName: string,
): Signature[] {
  const change = contract.supersedesId !== null;
  const offeredAt = change ? contract.employerSignedAt : contract.sentAt;
  return [
    {
      party: `For ${ctx.tenant.name}`,
      name: change ? contract.employerSignedName : (contract.sentByName ?? ctx.tenant.name),
      did: change ? 'Signed' : 'Offered',
      when: offeredAt && formatDateTime(ctx, offeredAt),
    },
    {
      party: personName,
      name: contract.acceptedName,
      did: change ? 'Signed' : 'Accepted',
      when: contract.acceptedAt && formatDateTime(ctx, contract.acceptedAt),
    },
  ];
}

export function PrintLink({ employeeId, contractId }: { employeeId: string; contractId: string }) {
  return (
    <Button asChild variant="outline" size="sm" className="self-start">
      <Link href={`/staff/${employeeId}/contract/${contractId}`}>
        <Printer aria-hidden /> Open to print or save
      </Link>
    </Button>
  );
}
