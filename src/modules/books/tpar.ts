/**
 * The taxable payments annual report (ADR-103). Pure: tested on its own (tests/unit/tpar.test.ts).
 * Amounts are integer cents.
 *
 * From the ATO's guidance: businesses providing building and construction services (when 50% or
 * more of their income is from them, this year or last), and businesses providing cleaning,
 * courier or road freight, information technology, or security, investigation or surveillance
 * services (when those services are 10% or more of GST turnover), report each contractor they
 * paid for those services in the financial year: ABN, name, address, the gross amount paid
 * including GST, the GST, and any tax withheld because no ABN was quoted. Payments for materials
 * only, and labour incidental to materials, are left out; an invoice for labour and materials is
 * reported in full. Due 28 August.
 */
import { isValidAbn } from '@/lib/abn';

import { nextBusinessDay } from './bas';

export const TPAR_INDUSTRIES = {
  building: {
    label: 'Building and construction',
    test: '50% or more of your business income is from building and construction services, this year or last',
  },
  cleaning: { label: 'Cleaning', test: 'these services are 10% or more of your GST turnover' },
  courier: {
    label: 'Courier and road freight',
    test: 'these services are 10% or more of your GST turnover',
  },
  it: {
    label: 'Information technology',
    test: 'these services are 10% or more of your GST turnover',
  },
  security: {
    label: 'Security, investigation or surveillance',
    test: 'these services are 10% or more of your GST turnover',
  },
} as const;

/** 28 August after the financial year, moved past a weekend. */
export function tparDueDate(yearEnd: string): string {
  return nextBusinessDay(`${yearEnd.slice(0, 4)}-08-28`);
}

/** The GST in part of a bill's payment: its share of the bill's GST, half up. */
export function gstInPayment(paidCents: number, billTotalCents: number, billGstCents: number) {
  if (billTotalCents <= 0) return 0;
  return Number(
    (BigInt(paidCents) * BigInt(billGstCents) * 2n + BigInt(billTotalCents)) /
      (BigInt(billTotalCents) * 2n),
  );
}

export const payeeKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export type TparPayment = {
  source: 'bill' | 'entry';
  /** The bill or ledger entry the payment is for (what an exclusion names). */
  sourceId: string;
  date: string;
  payeeName: string;
  grossCents: number;
  gstCents: number;
  excluded: string | null;
};

export type TparPayeeDetails = {
  id: string;
  name: string;
  abn: string | null;
  addressLine1: string | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
  reportable: boolean;
};

export type TparRow = {
  payee: TparPayeeDetails;
  grossCents: number;
  gstCents: number;
  withheldCents: number;
  payments: TparPayment[];
  /** What the report needs that is missing, in plain words. */
  missing: string[];
};

/**
 * Each reportable payee with what they were paid in the year, less excluded payments, and the
 * names paid that are not yet sorted into reportable or not.
 */
export function buildTpar(
  payments: TparPayment[],
  payees: TparPayeeDetails[],
): { rows: TparRow[]; unsorted: { name: string; grossCents: number; payments: number }[] } {
  const byKey = new Map(payees.map((payee) => [payeeKey(payee.name), payee]));
  const rows = new Map<string, TparRow>();
  const unsorted = new Map<string, { name: string; grossCents: number; payments: number }>();
  for (const payment of payments) {
    const key = payeeKey(payment.payeeName);
    const payee = byKey.get(key);
    if (!payee) {
      const item = unsorted.get(key) ?? {
        name: payment.payeeName.trim(),
        grossCents: 0,
        payments: 0,
      };
      item.grossCents += payment.grossCents;
      item.payments += 1;
      unsorted.set(key, item);
      continue;
    }
    if (!payee.reportable) continue;
    const row = rows.get(key) ?? {
      payee,
      grossCents: 0,
      gstCents: 0,
      withheldCents: 0,
      payments: [],
      missing: [],
    };
    row.payments.push(payment);
    if (!payment.excluded) {
      row.grossCents += payment.grossCents;
      row.gstCents += payment.gstCents;
    }
    rows.set(key, row);
  }
  for (const row of rows.values()) {
    const { payee } = row;
    if (!payee.abn) row.missing.push('ABN (or record tax withheld because none was quoted)');
    else if (!isValidAbn(payee.abn)) row.missing.push('A valid ABN');
    if (!payee.addressLine1 || !payee.suburb || !payee.state || !payee.postcode) {
      row.missing.push('Address');
    }
  }
  return {
    rows: [...rows.values()]
      .filter((row) => row.payments.length > 0)
      .sort((a, b) => a.payee.name.localeCompare(b.payee.name)),
    unsorted: [...unsorted.values()].sort((a, b) => b.grossCents - a.grossCents),
  };
}
