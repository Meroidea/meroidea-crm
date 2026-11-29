import { describe, expect, it } from 'vitest';

import { formatCents } from '@/modules/books/money';
import {
  ageDocuments,
  ageingBucket,
  cashFlowStatement,
  type CashAccount,
  type FlowLine,
} from '@/modules/books/statements';

describe('ageing', () => {
  it('ages by due date: not yet due is current, then 1–30, 31–60, 61–90, over 90', () => {
    const at = '2026-11-30';
    expect(ageingBucket(at, '2026-11-01', '2026-11-30', 'due')).toBe('current');
    expect(ageingBucket(at, '2026-10-01', '2026-11-29', 'due')).toBe('d1_30');
    expect(ageingBucket(at, '2026-10-01', '2026-10-31', 'due')).toBe('d1_30');
    expect(ageingBucket(at, '2026-09-01', '2026-10-30', 'due')).toBe('d31_60');
    // 1 September to 30 November is exactly 90 days; 31 August is 91.
    expect(ageingBucket(at, '2026-08-01', '2026-09-01', 'due')).toBe('d61_90');
    expect(ageingBucket(at, '2026-07-01', '2026-08-31', 'due')).toBe('over_90');
  });

  it('ages by document date when asked: the first 30 days are current', () => {
    expect(ageingBucket('2026-11-30', '2026-10-31', '2026-12-31', 'date')).toBe('current');
    expect(ageingBucket('2026-11-30', '2026-10-30', '2026-12-31', 'date')).toBe('d1_30');
  });

  it('groups by contact, totals each bucket, and leaves out what is settled', () => {
    const report = ageDocuments(
      [
        {
          id: '1',
          reference: 'INV-1',
          contact: 'Lumen',
          date: '2026-08-01',
          dueDate: '2026-08-15',
          total: '110.00',
          settled: '0.00',
          balance: '110.00',
        },
        {
          id: '2',
          reference: 'INV-2',
          contact: 'lumen ',
          date: '2026-11-20',
          dueDate: '2026-12-04',
          total: '55.50',
          settled: '0.00',
          balance: '55.50',
        },
        {
          id: '3',
          reference: 'INV-3',
          contact: 'Arbor',
          date: '2026-10-01',
          dueDate: '2026-10-15',
          total: '200.00',
          settled: '200.00',
          balance: '0.00',
        },
        {
          id: '4',
          reference: 'INV-4',
          contact: 'Arbor',
          date: '2026-10-01',
          dueDate: '2026-10-15',
          total: '300.00',
          settled: '100.00',
          balance: '200.00',
        },
      ],
      '2026-11-30',
    );
    expect(report.contacts.map((contact) => contact.contact)).toEqual(['Arbor', 'Lumen']);
    expect(report.contacts[1]?.buckets).toMatchObject({ current: '55.50', over_90: '110.00' });
    expect(report.contacts[0]?.documents).toHaveLength(1);
    expect(report.contacts[0]?.documents[0]).toMatchObject({ bucket: 'd31_60', daysOverdue: 46 });
    expect(report.totals).toEqual({
      current: '55.50',
      d1_30: '0.00',
      d31_60: '200.00',
      d61_90: '0.00',
      over_90: '110.00',
    });
    expect(report.total).toBe('365.50');
  });
});

const account = (
  id: string,
  type: CashAccount['type'],
  subtype: CashAccount['subtype'],
  extra: Partial<CashAccount> = {},
): CashAccount => ({
  id,
  code: id,
  name: id,
  type,
  subtype,
  isBank: false,
  systemKey: null,
  ...extra,
});

const ACCOUNTS: CashAccount[] = [
  account('bank', 'asset', 'bank', { isBank: true, systemKey: 'bank' }),
  account('card', 'liability', 'current_liability', { isBank: true }),
  account('ar', 'asset', 'current_asset', { systemKey: 'accounts_receivable' }),
  account('stock', 'asset', 'current_asset'),
  account('equip', 'asset', 'fixed_asset'),
  account('accdep', 'asset', 'fixed_asset'),
  account('ap', 'liability', 'current_liability', { systemKey: 'accounts_payable' }),
  account('gst', 'liability', 'current_liability', { systemKey: 'gst' }),
  account('ato', 'liability', 'current_liability', { systemKey: 'ato_clearing' }),
  account('loan', 'liability', 'non_current_liability'),
  account('owner', 'equity', 'equity'),
  account('sales', 'income', 'revenue'),
  account('interest', 'income', 'other_income'),
  account('rent', 'expense', 'expense'),
  account('dep', 'expense', 'expense'),
  account('interestpaid', 'expense', 'other_expense'),
];

let n = 0;
function entry(...lines: [string, string, string][]): FlowLine[] {
  n += 1;
  return lines.map(([accountId, debit, credit]) => ({
    entryId: `e${n}`,
    accountId,
    debit,
    credit,
  }));
}

describe('the statement of cash flows', () => {
  const lines = [
    // A cash sale with GST, and an invoice later paid.
    ...entry(['bank', '110.00', '0'], ['sales', '0', '100.00'], ['gst', '0', '10.00']),
    ...entry(['ar', '220.00', '0'], ['sales', '0', '200.00'], ['gst', '0', '20.00']),
    ...entry(['bank', '220.00', '0'], ['ar', '0', '220.00']),
    // Rent paid by card, and a bill later paid from the bank.
    ...entry(['rent', '50.00', '0'], ['gst', '5.00', '0'], ['card', '0', '55.00']),
    ...entry(['stock', '300.00', '0'], ['gst', '30.00', '0'], ['ap', '0', '330.00']),
    ...entry(['ap', '330.00', '0'], ['bank', '0', '330.00']),
    // Equipment bought outright, with GST; depreciation (no cash).
    ...entry(['equip', '1000.00', '0'], ['gst', '100.00', '0'], ['bank', '0', '1100.00']),
    ...entry(['dep', '200.00', '0'], ['accdep', '0', '200.00']),
    // A loan in, a repayment with interest, owner money in and out.
    ...entry(['bank', '5000.00', '0'], ['loan', '0', '5000.00']),
    ...entry(['loan', '400.00', '0'], ['interestpaid', '25.00', '0'], ['bank', '0', '425.00']),
    ...entry(['bank', '1000.00', '0'], ['owner', '0', '1000.00']),
    ...entry(['owner', '150.00', '0'], ['bank', '0', '150.00']),
    // GST settled with the ATO; interest received; a transfer to pay the card.
    ...entry(['ato', '15.00', '0'], ['bank', '0', '15.00']),
    ...entry(['bank', '3.00', '0'], ['interest', '0', '3.00']),
    ...entry(['card', '55.00', '0'], ['bank', '0', '55.00']),
  ];
  const statement = cashFlowStatement({ accounts: ACCOUNTS, lines, openingCash: 50_000n });
  const amount = (line: string) => statement.lines.find((row) => row.line === line)?.amount;

  it('shows receipts and payments including GST, and GST on equipment in operating activities', () => {
    expect(amount('receipts_from_customers')).toBe('330.00');
    // Rent and GST by card (55) and the bill paid (330).
    expect(amount('payments_to_suppliers_and_employees')).toBe('-385.00');
    expect(amount('gst_on_assets')).toBe('-100.00');
    expect(amount('taxes_paid')).toBe('-15.00');
    expect(amount('other_income_received')).toBe('3.00');
    expect(amount('other_expenses_paid')).toBe('-25.00');
    expect(statement.operating).toBe('-192.00');
  });

  it('puts equipment in investing and loans and owner money in financing', () => {
    expect(amount('purchase_of_assets')).toBe('-1000.00');
    expect(statement.investing).toBe('-1000.00');
    expect(amount('proceeds_from_borrowings')).toBe('5000.00');
    expect(amount('repayment_of_borrowings')).toBe('-400.00');
    expect(amount('owner_contributions')).toBe('1000.00');
    expect(amount('owner_drawings')).toBe('-150.00');
    expect(statement.financing).toBe('5450.00');
  });

  it('adds up: opening cash plus the net change is closing cash', () => {
    expect(statement.netChange).toBe('4258.00');
    expect(statement.openingCash).toBe('500.00');
    expect(statement.closingCash).toBe('4758.00');
    expect(statement.balanced).toBe(true);
  });

  it('reconciles operating cash flow to net profit', () => {
    // Profit: 100 + 200 + 3 − 50 − 200 − 25 = 28.
    expect(statement.reconciliation.netProfit).toBe('28.00');
    // Depreciation is the non-cash item in investing.
    expect(statement.reconciliation.nonCashItems).toBe('200.00');
    expect(statement.reconciliation.operating).toBe(statement.operating);
  });

  it('holds for any balanced entries: the reconciliation and opening plus change equal closing', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const ids = ACCOUNTS.map((candidate) => candidate.id);
    for (let run = 0; run < 200; run += 1) {
      const generated: FlowLine[] = [];
      for (let e = 0; e < 25; e += 1) {
        n += 1;
        const count = 2 + Math.floor(random() * 3);
        let balance = 0n;
        for (let i = 0; i < count; i += 1) {
          const accountId = ids[Math.floor(random() * ids.length)]!;
          const cents =
            i === count - 1 ? -balance : BigInt(Math.floor(random() * 200_000) - 100_000);
          balance += cents;
          if (cents === 0n) continue;
          generated.push({
            entryId: `r${n}`,
            accountId,
            debit: cents > 0n ? formatCents(cents) : '0',
            credit: cents < 0n ? formatCents(-cents) : '0',
          });
        }
      }
      const result = cashFlowStatement({ accounts: ACCOUNTS, lines: generated, openingCash: 0n });
      expect(result.balanced).toBe(true);
      expect(result.reconciliation.operating).toBe(result.operating);
    }
  });
});
