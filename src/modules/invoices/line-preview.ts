/**
 * Whole-number previews of a priced line, for forms: cents × thousandths, rounded half up. The
 * saved figures always come from the database (invoices and quotes alike).
 */
export function lineCents(unitPrice: string, quantity: string): bigint | null {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(unitPrice) || !/^\d{1,7}(\.\d{1,3})?$/.test(quantity))
    return null;
  const scaled = (value: string, places: number) => {
    const [whole = '0', fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(places, '0'));
  };
  return (scaled(unitPrice, 2) * scaled(quantity, 3) + 500n) / 1000n;
}

export const centsToMoney = (cents: bigint) =>
  `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;

/** Tax on a subtotal in cents at a percentage such as "10" or "12.5", rounded half up. */
export function taxCents(subtotal: bigint, taxRate: string | undefined): bigint {
  const rate = /^\d{1,3}(\.\d{1,2})?$/.test(taxRate ?? '') ? (taxRate as string) : '0';
  const [whole = '0', fraction = ''] = rate.split('.');
  return (subtotal * BigInt(whole + fraction.padEnd(2, '0')) + 5000n) / 10000n;
}
