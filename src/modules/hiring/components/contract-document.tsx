import type { Letterhead } from '@/modules/hiring/types';

import { ContractBody } from './contract-body';

export type Signature = {
  /** Who signs, such as "For Example Cafe" or the person's name. */
  party: string;
  name: string | null;
  /** What they did, such as "Accepted". */
  did: string;
  /** When, already written in the business's timezone; null until they have. */
  when: string | null;
};

/** A contract as a finished page: the business's heading, the wording and who has signed. */
export function ContractDocument({
  letterhead,
  body,
  signatures,
}: {
  letterhead: Letterhead;
  body: string;
  signatures: Signature[];
}) {
  const { name, legalName, businessNumber, color } = letterhead;
  const registered = legalName && legalName.toLowerCase() !== name.toLowerCase() ? legalName : null;
  return (
    <article className="overflow-hidden rounded-xl border bg-card print:overflow-visible print:rounded-none print:border-0">
      <div
        aria-hidden
        className="h-1.5 bg-primary print:[print-color-adjust:exact]"
        style={color ? { backgroundColor: color } : undefined}
      />
      <div className="px-5 py-6 sm:px-8 sm:py-8 print:px-0">
        <header className="mb-6 border-b pb-4">
          <p className="text-lg font-semibold tracking-tight wrap-anywhere">{name}</p>
          {(registered || businessNumber) && (
            <p className="text-xs text-muted-foreground">
              {[registered, businessNumber && `ABN ${businessNumber}`].filter(Boolean).join(', ')}
            </p>
          )}
        </header>
        <ContractBody body={body} />
        <section aria-label="Signatures" className="mt-8 break-inside-avoid border-t pt-5">
          <div className="grid gap-5 sm:grid-cols-2 print:grid-cols-2">
            {signatures.map((signature) => (
              <div key={signature.party} className="text-sm">
                <p className="text-muted-foreground">{signature.party}</p>
                <p className="mt-2 min-h-7 border-b pb-1 text-base font-medium wrap-anywhere">
                  {signature.when && signature.name}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {signature.when ? `${signature.did} online ${signature.when}` : 'Not signed yet'}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </article>
  );
}
