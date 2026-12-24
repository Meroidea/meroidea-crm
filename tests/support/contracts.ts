import { eq } from 'drizzle-orm';

import { employmentContracts } from '@/db/schema';
import { contractShape, saveContractDetails } from '@/modules/hiring/contract-details-service';
import { emptyDetails, missingDetails } from '@/modules/hiring/contract-fields';
import { sendContract } from '@/modules/hiring/service';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

/** Fills in every required placeholder of a draft, as an admin does before sending it. */
export async function fillContract(ctx: TenantContext, contractId: string): Promise<void> {
  const [contract] = await withRls(ctx, (tx) =>
    tx.select().from(employmentContracts).where(eq(employmentContracts.id, contractId)),
  );
  if (contract?.status !== 'draft') return;
  const shape = contractShape(contract);
  const details = contract.details ?? emptyDetails(shape);
  await saveContractDetails(ctx, {
    id: contractId,
    details: {
      ...details,
      fields: {
        ...details.fields,
        ...Object.fromEntries(
          missingDetails(shape, details).map((field) => [
            field.key,
            field.options?.[0] ?? `Sample ${field.placeholder}`,
          ]),
        ),
      },
    },
  });
}

/** Fills in a draft and sends it, for tests about what happens afterwards. */
export async function sendFilled(ctx: TenantContext, contractId: string) {
  await fillContract(ctx, contractId);
  return sendContract(ctx, contractId);
}
