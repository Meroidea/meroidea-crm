import { formatCents, parseCents, rateBasisPoints } from '@/modules/books/money';

/**
 * The lines a day's takings are posted as (ADR-117). A point of sale reports the gross and the
 * tax in it; part of the day may be tax-free. The taxed part is worked back from the tax at the
 * code's rate, so the books' tax matches what the point of sale reported (to the cent the rate
 * allows), and the rest is posted without tax. Amounts are tax-inclusive. Pure.
 */
export type TakingsItem = {
  accountId: string;
  description: string | null;
  amount: string;
  taxCodeId: string | null;
};

export function takingsItems(input: {
  gross: string;
  tax: string;
  incomeAccountId: string;
  taxCodeId: string | null;
  /** The tax code's rate, such as "10.00"; null when there is no code. */
  rate: string | null;
}): TakingsItem[] {
  const gross = parseCents(input.gross) ?? 0n;
  const tax = parseCents(input.tax) ?? 0n;
  const points = input.taxCodeId ? rateBasisPoints(input.rate) : null;
  if (gross === 0n) return [];
  if (!points || tax === 0n) {
    return [
      {
        accountId: input.incomeAccountId,
        description: null,
        amount: formatCents(gross),
        taxCodeId: null,
      },
    ];
  }
  // tax = taxed × r / (1 + r), so taxed = tax × (1 + r) / r, rounded to the cent.
  const raw = (tax * (10000n + points) * 2n + points) / (points * 2n);
  const taxed = raw > gross ? gross : raw;
  const items: TakingsItem[] = [
    {
      accountId: input.incomeAccountId,
      description: null,
      amount: formatCents(taxed),
      taxCodeId: input.taxCodeId,
    },
  ];
  if (gross > taxed) {
    items.push({
      accountId: input.incomeAccountId,
      description: 'Tax-free sales',
      amount: formatCents(gross - taxed),
      taxCodeId: null,
    });
  }
  return items;
}
