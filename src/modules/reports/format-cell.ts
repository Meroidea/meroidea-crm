import { formatCalendarDate } from '@/lib/format';

import { centsOf, type Cell, type ColumnKind } from './document';

/**
 * How a report's figures read on the page and in the PDF (ADR-120). Money is formatted from its
 * exact cents, always with two decimals, never through floating point.
 */

const symbols = new Map<string, string>();

function currencySymbol(currency: string): string {
  const known = symbols.get(currency);
  if (known !== undefined) return known;
  let symbol = `${currency} `;
  try {
    symbol =
      new Intl.NumberFormat('en-AU', {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol',
      })
        .formatToParts(0)
        .find((part) => part.type === 'currency')?.value ?? symbol;
  } catch {
    // An unknown code reads as itself.
  }
  symbols.set(currency, symbol);
  return symbol;
}

const grouped = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 });
const numbers = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 2 });

export function formatMoneyExact(value: Cell, currency: string): string {
  const cents = centsOf(value);
  if (cents === null) return '—';
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const whole = grouped.format(absolute / 100n);
  const fraction = String(absolute % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}${currencySymbol(currency)}${whole}.${fraction}`;
}

export function formatCell(kind: ColumnKind, value: Cell, currency: string): string {
  if (value === null || value === undefined || value === '') return kind === 'text' ? '' : '—';
  switch (kind) {
    case 'money':
      return formatMoneyExact(value, currency);
    case 'number': {
      const number = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(number) ? numbers.format(number) : String(value);
    }
    case 'percent': {
      const number = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(number) ? `${numbers.format(number)}%` : String(value);
    }
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? formatCalendarDate(value)
        : String(value);
    case 'text':
      return String(value);
  }
}

/** A figure that reads below zero, for colouring. */
export function isNegative(kind: ColumnKind, value: Cell): boolean {
  if (kind === 'money') return (centsOf(value) ?? 0n) < 0n;
  if (kind === 'number' || kind === 'percent') return typeof value === 'number' && value < 0;
  return false;
}
