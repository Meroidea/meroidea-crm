import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import { PrintButton } from '@/components/data/print-button';
import { Button } from '@/components/ui/button';
import { ContractDocument } from '@/modules/hiring/components/contract-document';
import { getEmployee } from '@/modules/hiring/queries';
import { requirePermission, requireTenantContext } from '@/server/context';

import { letterheadOf, signaturesOf } from '../../_sections/contract-page';

export const metadata: Metadata = { title: 'Contract' };

/** One contract on its own, for printing or saving as a PDF. */
export default async function ContractPrintPage({
  params,
}: PageProps<'/staff/[id]/contract/[contractId]'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'employees.manage');
  const ids = z.object({ id: z.uuid(), contractId: z.uuid() }).safeParse(await params);
  if (!ids.success) notFound();
  const employee = await getEmployee(ctx, ids.data.id);
  const contract = employee?.contracts.find((item) => item.id === ids.data.contractId);
  if (!employee || !contract?.body) notFound();

  return (
    <div className="flex w-full max-w-3xl flex-col gap-4">
      <div className="no-print flex flex-wrap justify-between gap-2">
        <Button asChild variant="ghost">
          <Link href={`/staff/${employee.id}?section=documents`}>
            <ArrowLeft aria-hidden /> Back to {employee.firstName}
          </Link>
        </Button>
        <PrintButton />
      </div>
      <ContractDocument
        letterhead={letterheadOf(ctx)}
        body={contract.body}
        signatures={signaturesOf(ctx, contract, `${employee.firstName} ${employee.lastName}`)}
      />
    </div>
  );
}
