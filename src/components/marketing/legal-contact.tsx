import Link from 'next/link';

import { legalOperator } from '@/server/legal';

/** Who runs Meroidea and how to reach them about privacy (ADR-108). Details left unset are omitted. */
export function LegalContact() {
  const operator = legalOperator();
  return (
    <address className="rounded-lg border bg-card p-4 text-sm leading-6 not-italic">
      <p className="font-medium">{operator.name}</p>
      {operator.abn && <p>ABN {operator.abn}</p>}
      {operator.postalAddress && <p>{operator.postalAddress}</p>}
      {operator.email && (
        <p>
          Email:{' '}
          <a
            href={`mailto:${operator.email}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            {operator.email}
          </a>
        </p>
      )}
      <p>
        Or write to us through the{' '}
        <Link href="/#contact" className="text-primary underline-offset-4 hover:underline">
          contact form
        </Link>{' '}
        on our home page, and mention &ldquo;privacy&rdquo; in your message.
      </p>
    </address>
  );
}

/** The operator's name, for sentences such as "<name> runs Meroidea". */
export function operatorName(): string {
  return legalOperator().name;
}
