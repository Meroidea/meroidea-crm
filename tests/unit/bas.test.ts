import { describe, expect, it } from 'vitest';

import {
  attributeSettlement,
  basDueDate,
  classifyItem,
  computeBas,
  divideRounded,
  EMPTY_MANUAL,
  itemFromLedgerLine,
  nextBusinessDay,
  parsePeriodKey,
  periodContaining,
  periodsBetween,
  wholeDollars,
  type BasItem,
  type BasRegistrations,
  type CashDocumentLine,
} from '@/modules/books/bas';
import type { AccountType, TaxAppliesTo, TaxKind } from '@/modules/books/packs';
import { saveBasDraftSchema } from '@/modules/books/schemas';

const GST_ONLY: BasRegistrations = {
  gst: true,
  paygWithholding: false,
  fuelTaxCredits: false,
  wineEqualisationTax: false,
  luxuryCarTax: false,
  fbtInstalments: false,
};

type Code = { id: string; code: string; kind: TaxKind; appliesTo: TaxAppliesTo; rate: string };
const CODES = {
  GST: { id: 't-gst', code: 'GST', kind: 'taxable', appliesTo: 'sales', rate: '10.00' },
  GSTP: { id: 't-gstp', code: 'GST-P', kind: 'taxable', appliesTo: 'purchases', rate: '10.00' },
  FRE: { id: 't-fre', code: 'FRE', kind: 'gst_free', appliesTo: 'sales', rate: '0.00' },
  FREP: { id: 't-frep', code: 'FRE-P', kind: 'gst_free', appliesTo: 'purchases', rate: '0.00' },
  CAP: { id: 't-cap', code: 'CAP', kind: 'capital', appliesTo: 'purchases', rate: '10.00' },
  EXP: { id: 't-exp', code: 'EXP', kind: 'export', appliesTo: 'sales', rate: '0.00' },
  INP: { id: 't-inp', code: 'INP', kind: 'input_taxed', appliesTo: 'both', rate: '0.00' },
  BASX: { id: 't-basx', code: 'BASX', kind: 'out_of_scope', appliesTo: 'both', rate: '0.00' },
} satisfies Record<string, Code>;

let entry = 0;
/** A ledger line: `side` and dollars as typed, tax in dollars. */
function line(
  accountType: AccountType,
  side: 'debit' | 'credit',
  amount: string,
  code: Code | null,
  tax = '0.00',
  extra: Partial<BasItem> = {},
): BasItem {
  entry += 1;
  return itemFromLedgerLine({
    entryId: `e${entry}`,
    entryNumber: entry,
    date: '2026-08-15',
    description: 'test',
    late: false,
    accountId: `a-${accountType}`,
    accountCode: '000',
    accountName: accountType,
    accountType,
    taxCodeId: code?.id ?? null,
    taxCode: code?.code ?? null,
    taxKind: code?.kind ?? null,
    taxAppliesTo: code?.appliesTo ?? null,
    taxRate: code?.rate ?? null,
    debit: side === 'debit' ? amount : '0.00',
    credit: side === 'credit' ? amount : '0.00',
    taxAmount: code ? tax : null,
    ...extra,
  });
}

function bas(items: BasItem[], options: Partial<Parameters<typeof computeBas>[0]> = {}) {
  return computeBas({
    items,
    payroll: null,
    manual: EMPTY_MANUAL,
    registrations: GST_ONLY,
    basis: 'accrual',
    gstAccountMovement: null,
    ...options,
  });
}

describe('BAS periods and due dates', () => {
  it('uses the ATO calendar quarters and their due dates, moving a weekend to Monday', () => {
    expect(periodContaining('2026-08-15', 'quarterly', 7)).toMatchObject({
      key: '2026-07-01_2026-09-30',
      label: 'Jul–Sep 2026',
      dueDate: '2026-10-28',
    });
    // 28 February 2027 is a Sunday.
    expect(periodContaining('2026-11-02', 'quarterly', 7).dueDate).toBe('2027-03-01');
    expect(periodContaining('2027-02-10', 'quarterly', 7).dueDate).toBe('2027-04-28');
    expect(periodContaining('2027-06-30', 'quarterly', 7).dueDate).toBe('2027-07-28');
  });

  it('gives a registered agent the lodgment program dates, without extending the December quarter', () => {
    expect(basDueDate('quarterly', '2026-09-30', { agent: true })).toBe('2026-11-25');
    expect(basDueDate('quarterly', '2026-12-31', { agent: true })).toBe('2027-03-01');
    expect(basDueDate('quarterly', '2027-03-31', { agent: true })).toBe('2027-05-26');
    expect(basDueDate('quarterly', '2027-06-30', { agent: true })).toBe('2027-08-25');
  });

  it('makes a monthly statement due on the 21st of the next month', () => {
    expect(periodContaining('2026-11-09', 'monthly', 7)).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-30',
      label: 'Nov 2026',
      dueDate: '2026-12-21',
    });
    // 21 March 2027 is a Sunday.
    expect(basDueDate('monthly', '2027-02-28')).toBe('2027-03-22');
    expect(basDueDate('monthly', '2026-12-31')).toBe('2027-01-21');
    // Through an agent, December is due 21 February (a Sunday in 2027).
    expect(basDueDate('monthly', '2026-12-31', { agent: true })).toBe('2027-02-22');
  });

  it('makes an annual GST return cover the financial year, due 31 October after it', () => {
    expect(periodContaining('2026-03-04', 'annual', 7)).toMatchObject({
      start: '2025-07-01',
      end: '2026-06-30',
      label: 'Year to 30 Jun 2026',
      // 31 October 2026 is a Saturday.
      dueDate: '2026-11-02',
    });
    expect(periodContaining('2026-12-25', 'annual', 7).end).toBe('2027-06-30');
  });

  it('handles a leap February and lists periods newest first', () => {
    expect(periodContaining('2028-02-10', 'monthly', 7).end).toBe('2028-02-29');
    const periods = periodsBetween('2026-07-01', '2027-01-15', 'quarterly', 7);
    expect(periods.map((period) => period.key)).toEqual([
      '2027-01-01_2027-03-31',
      '2026-10-01_2026-12-31',
      '2026-07-01_2026-09-30',
    ]);
  });

  it('reads only well-formed period keys', () => {
    expect(parsePeriodKey('2026-07-01_2026-09-30')).toEqual({
      start: '2026-07-01',
      end: '2026-09-30',
    });
    expect(parsePeriodKey('2026-09-30_2026-07-01')).toBeNull();
    expect(parsePeriodKey('2026-07-01')).toBeNull();
    expect(parsePeriodKey('x_y')).toBeNull();
    expect(parsePeriodKey('2026-07-01_2026-09-30_1')).toBeNull();
  });

  it('moves only weekends', () => {
    expect(nextBusinessDay('2026-10-31')).toBe('2026-11-02');
    expect(nextBusinessDay('2027-10-31')).toBe('2027-11-01');
    expect(nextBusinessDay('2026-12-21')).toBe('2026-12-21');
  });
});

describe('rounding', () => {
  it('drops cents towards zero for labels', () => {
    expect(wholeDollars(1_234_599n)).toBe(12_345n);
    expect(wholeDollars(99n)).toBe(0n);
    expect(wholeDollars(-150n)).toBe(-1n);
  });

  it('rounds division half away from zero', () => {
    expect(divideRounded(5n, 2n)).toBe(3n);
    expect(divideRounded(-5n, 2n)).toBe(-3n);
    expect(divideRounded(4n, 3n)).toBe(1n);
    expect(divideRounded(-4n, 3n)).toBe(-1n);
  });
});

describe('classifying lines', () => {
  it('puts each kind of sale and purchase on its labels', () => {
    const cases: [BasItem, string, string[]][] = [
      [line('income', 'credit', '100.00', CODES.GST, '10.00'), 'sales', ['G1']],
      [line('income', 'credit', '100.00', CODES.FRE), 'sales', ['G1', 'G3']],
      [line('income', 'credit', '100.00', CODES.EXP), 'sales', ['G1', 'G2']],
      [line('income', 'credit', '100.00', CODES.INP), 'sales', ['G1', 'G4']],
      [line('asset', 'debit', '2000.00', CODES.CAP, '200.00'), 'purchases', ['G10']],
      [line('expense', 'debit', '50.00', CODES.GSTP, '5.00'), 'purchases', ['G11']],
      [line('expense', 'debit', '30.00', CODES.FREP), 'purchases', ['G11', 'G14']],
      [line('expense', 'debit', '30.00', CODES.INP), 'purchases', ['G11', 'G14']],
      [line('expense', 'debit', '30.00', CODES.BASX), 'none', ['excluded']],
      [line('expense', 'debit', '30.00', null), 'none', ['uncoded']],
      [line('liability', 'credit', '30.00', null), 'none', ['excluded']],
    ];
    for (const [item, side, labels] of cases) {
      const classified = classifyItem(item);
      expect(classified.side).toBe(side);
      expect(classified.labels).toEqual(labels);
    }
  });

  it('counts a sale and a purchase including GST, each positive on its own side', () => {
    const sale = classifyItem(line('income', 'credit', '100.00', CODES.GST, '10.00'));
    expect([sale.gross, sale.gst]).toEqual([11_000n, 1_000n]);
    const purchase = classifyItem(line('expense', 'debit', '50.00', CODES.GSTP, '5.00'));
    expect([purchase.gross, purchase.gst]).toEqual([5_500n, 500n]);
  });

  it('takes credit notes, supplier credits, refunds and reversals off what they undo', () => {
    // A customer credit note debits income.
    const credit = classifyItem(line('income', 'debit', '20.00', CODES.GST, '2.00'));
    expect([credit.side, credit.gross, credit.gst]).toEqual(['sales', -2_200n, -200n]);
    // A supplier's credit, or a refund as money in, credits the expense.
    const refund = classifyItem(line('expense', 'credit', '10.00', CODES.GSTP, '1.00'));
    expect([refund.side, refund.gross, refund.gst]).toEqual(['purchases', -1_100n, -100n]);
  });
});

describe('computing the statement', () => {
  it('works out a simple quarter, dropping cents from every label', () => {
    const result = bas([
      line('income', 'credit', '10000.45', CODES.GST, '1000.05'),
      line('income', 'credit', '500.00', CODES.FRE),
      line('income', 'credit', '250.00', CODES.EXP),
      line('expense', 'debit', '3000.00', CODES.GSTP, '300.00'),
      line('asset', 'debit', '1500.00', CODES.CAP, '150.00'),
      line('expense', 'debit', '40.00', CODES.FREP),
      line('expense', 'debit', '999.00', CODES.BASX),
    ]);
    const l = result.labels;
    expect(l.G1).toBe(11_750n); // 11000.50 + 500 + 250
    expect([l.G2, l.G3, l.G4, l.G5, l.G6]).toEqual([250n, 500n, 0n, 750n, 11_000n]);
    expect(l.G9).toBe(1_000n);
    expect([l.G10, l.G11, l.G12, l.G14, l.G17]).toEqual([1_650n, 3_340n, 4_990n, 40n, 4_950n]);
    expect(l.G20).toBe(450n);
    expect(l['1A']).toBe(1_000n); // 1000.05: cents dropped
    expect(l['1B']).toBe(450n);
    expect([l['8A'], l['8B'], l['9']]).toEqual([1_000n, 450n, 550n]);
    expect(result.netPayable).toBe(550n);
    expect(result.exact.gstOnSales).toBe(100_005n);
  });

  it('nets credit notes within the period and reports a refund when purchases outweigh sales', () => {
    const result = bas([
      line('income', 'credit', '1000.00', CODES.GST, '100.00'),
      line('income', 'debit', '200.00', CODES.GST, '20.00'),
      line('expense', 'debit', '5000.00', CODES.GSTP, '500.00'),
    ]);
    expect(result.labels.G1).toBe(880n);
    expect(result.labels['1A']).toBe(80n);
    expect(result.labels['1B']).toBe(500n);
    expect(result.netPayable).toBe(-420n);
    expect(result.labels['9']).toBe(420n);
  });

  it('never shows a negative label: GST owed back on sales moves to 1B', () => {
    const result = bas([line('income', 'debit', '300.00', CODES.GST, '30.00')]);
    expect(result.labels['1A']).toBe(0n);
    expect(result.labels['1B']).toBe(30n);
    expect(result.labels.G1).toBe(0n);
    expect(result.checks.map((check) => check.code)).toContain('negative_label');
  });

  it('adds typed adjustments as one eleventh GST', () => {
    const result = bas([line('income', 'credit', '1000.00', CODES.GST, '100.00')], {
      manual: { ...EMPTY_MANUAL, g7: 11_000n, g15: 2_200n, g18: 0n },
    });
    expect(result.labels.G7).toBe(110n);
    expect(result.labels.G15).toBe(22n);
    // 100 + 10 on sales; private use takes 2 off purchases GST, which would be below nothing, so
    // it is owed on 1A instead of shown as a negative 1B.
    expect(result.labels['1B']).toBe(0n);
    expect(result.labels['1A']).toBe(112n);
  });

  it('includes PAYG withholding and instalments in the summary', () => {
    const result = bas([line('income', 'credit', '1000.00', CODES.GST, '100.00')], {
      registrations: { ...GST_ONLY, paygWithholding: true },
      payroll: { gross: 1_234_567n, withheld: 234_599n },
      manual: { ...EMPTY_MANUAL, w4: 4_700n, instalmentOption: 'rate', t1: 5_000_000n, t2: '4.5' },
    });
    const l = result.labels;
    expect([l.W1, l.W2, l.W4, l.W5, l['4']]).toEqual([12_345n, 2_345n, 47n, 2_392n, 2_392n]);
    expect([l.T1, l.T11, l['5A']]).toEqual([50_000n, 2_250n, 2_250n]);
    expect(l['8A']).toBe(100n + 2_392n + 2_250n);
    expect(result.netPayable).toBe(4_742n);
  });

  it('takes a varied amount for the quarter (T9) over the notice amount (T7), as the form says', () => {
    const result = bas([], {
      manual: {
        ...EMPTY_MANUAL,
        instalmentOption: 'amount',
        t7: 300_000n,
        t8: 600_000n,
        t9: 150_000n,
        t4: '23',
        b5: 10_000n,
      },
    });
    // T8 is the estimated tax for the year: shown, never paid at 5A.
    expect(result.labels.T8).toBe(6_000n);
    expect(result.labels.T9).toBe(1_500n);
    expect(result.labels['5A']).toBe(1_500n);
    expect(result.labels['5B']).toBe(100n);
    expect(result.netPayable).toBe(1_400n);
  });

  it('adds a deferred company/fund instalment at label 7 to 8A, as form NAT 4189 does', () => {
    const result = bas([], { manual: { ...EMPTY_MANUAL, a7: 25_099n } });
    expect(result.labels['7']).toBe(250n);
    expect(result.labels['8A']).toBe(250n);
  });

  it('counts fuel tax credits as owed to the business and an over claim as owed by it', () => {
    const result = bas([], {
      registrations: { ...GST_ONLY, fuelTaxCredits: true },
      manual: { ...EMPTY_MANUAL, d7: 50_000n, c7: 10_000n },
    });
    expect(result.labels['8B']).toBe(500n);
    expect(result.labels['8A']).toBe(100n);
    expect(result.netPayable).toBe(-400n);
  });

  it('lays out wine and luxury car tax through 2A, 2B and 3, as the full forms do', () => {
    const result = bas([line('income', 'credit', '1000.00', CODES.GST, '100.00')], {
      registrations: { ...GST_ONLY, wineEqualisationTax: true, luxuryCarTax: true },
      manual: { ...EMPTY_MANUAL, c1: 20_000n, d1: 5_000n, e1: 30_000n, f1: 0n },
    });
    const l = result.labels;
    expect([l['2A'], l['2B'], l['3']]).toEqual([600n, 50n, 550n]);
    expect([l['8A'], l['8B'], l['9']]).toEqual([600n, 50n, 550n]);
  });

  it('shows 3 without a sign when credits are larger', () => {
    const result = bas([line('expense', 'debit', '1000.00', CODES.GSTP, '100.00')]);
    expect([result.labels['2A'], result.labels['2B'], result.labels['3']]).toEqual([
      0n,
      100n,
      100n,
    ]);
  });

  it('ignores labels for taxes the business is not registered for', () => {
    const result = bas([], { manual: { ...EMPTY_MANUAL, c1: 90_000n, d7: 90_000n, w3: 90_000n } });
    expect(result.labels['1C']).toBe(0n);
    expect(result.labels['7D']).toBe(0n);
    expect(result.labels.W3).toBe(0n);
  });

  it('refuses to work out W1 and W2 for someone who cannot see pay', () => {
    const result = bas([], {
      registrations: { ...GST_ONLY, paygWithholding: true },
      payroll: null,
    });
    const check = result.checks.find((candidate) => candidate.code === 'payroll_hidden');
    expect(check?.severity).toBe('error');
  });
});

describe('checks before lodging', () => {
  it('flags lines left off, codes on the wrong side and GST under a tax-free code', () => {
    const result = bas([
      line('expense', 'debit', '80.00', null),
      line('expense', 'debit', '80.00', CODES.GST, '8.00'),
      line('expense', 'debit', '80.00', CODES.FREP, '8.00'),
    ]);
    const codes = result.checks.map((check) => check.code);
    expect(codes).toEqual(expect.arrayContaining(['uncoded', 'wrong_side', 'tax_on_zero_rate']));
  });

  it('flags GST that is not the rate of the amount, allowing a cent of rounding', () => {
    const fine = bas([line('expense', 'debit', '100.01', CODES.GSTP, '10.00')]);
    expect(fine.checks.map((check) => check.code)).not.toContain('tax_mismatch');
    const off = bas([line('expense', 'debit', '100.00', CODES.GSTP, '12.00')]);
    expect(off.checks.map((check) => check.code)).toContain('tax_mismatch');
  });

  it('notices the GST account moving by more than the taxed lines', () => {
    const items = [line('income', 'credit', '100.00', CODES.GST, '10.00')];
    expect(bas(items, { gstAccountMovement: 1_000n }).checks).toHaveLength(0);
    const off = bas(items, { gstAccountMovement: 1_500n });
    expect(off.checks.map((check) => check.code)).toContain('gst_account_differs');
  });

  it('reminds about tax invoices only above $82.50 including GST', () => {
    const under = bas([line('expense', 'debit', '75.00', CODES.GSTP, '7.50')]);
    expect(under.checks.map((check) => check.code)).not.toContain('tax_invoice_needed');
    const over = bas([line('expense', 'debit', '75.01', CODES.GSTP, '7.50')]);
    expect(over.checks.map((check) => check.code)).toContain('tax_invoice_needed');
  });

  it('warns of GST on an account that usually has none, and only notes the reverse', () => {
    const bankFee = line('expense', 'debit', '20.00', CODES.GSTP, '2.00', {
      accountUsualKind: 'gst_free',
      accountUsualRate: '0.00',
    });
    const bread = line('expense', 'debit', '50.00', CODES.FREP, '0.00', {
      accountUsualKind: 'taxable',
      accountUsualRate: '10.00',
    });
    const usual = line('expense', 'debit', '50.00', CODES.GSTP, '5.00', {
      accountUsualKind: 'taxable',
      accountUsualRate: '10.00',
    });
    const checks = bas([bankFee, bread, usual]).checks;
    expect(checks.find((check) => check.code === 'gst_unusual_for_account')).toMatchObject({
      severity: 'warning',
      entryIds: [bankFee.entryId],
    });
    expect(checks.find((check) => check.code === 'no_gst_unusual_for_account')).toMatchObject({
      severity: 'info',
      entryIds: [bread.entryId],
    });
  });

  it('shows the amount of a line left off for having no tax code', () => {
    const classified = classifyItem(line('expense', 'debit', '40.00', null));
    expect(classified.gross).toBe(4_000n);
    expect(bas([line('expense', 'debit', '40.00', null)]).labels.G11).toBe(0n);
  });

  it('says when late entries from a lodged period are included', () => {
    const result = bas([line('income', 'credit', '100.00', CODES.GST, '10.00', { late: true })]);
    expect(result.checks.map((check) => check.code)).toContain('late_entries');
  });
});

describe('cash basis', () => {
  const docLine = (
    code: Code,
    accountType: AccountType,
    net: bigint,
    tax: bigint,
  ): CashDocumentLine => ({
    accountId: `a-${accountType}`,
    accountCode: '000',
    accountName: accountType,
    accountType,
    taxCodeId: code.id,
    taxCode: code.code,
    taxKind: code.kind,
    taxAppliesTo: code.appliesTo,
    taxRate: code.rate,
    net,
    tax,
  });
  const settle = (allocated: bigint, lines: CashDocumentLine[], sign: 1n | -1n = 1n) =>
    attributeSettlement({
      entryId: 'p1',
      entryNumber: 1,
      date: '2026-08-20',
      description: 'Payment',
      late: false,
      sign,
      allocated,
      lines,
    });

  it('reports GST on the part of an invoice that was paid', () => {
    const items = settle(5_500n, [docLine(CODES.GST, 'income', 10_000n, 1_000n)]);
    expect(items).toHaveLength(1);
    expect([items[0]?.net, items[0]?.tax]).toEqual([5_000n, 500n]);
  });

  it('adds up to the invoice exactly once it is paid in thirds', () => {
    const invoice = [docLine(CODES.GST, 'income', 10_000n, 1_000n)];
    const parts = [3_666n, 3_667n, 3_667n].flatMap((amount) => settle(amount, invoice));
    expect(parts.reduce((sum, item) => sum + item.net + item.tax, 0n)).toBe(11_000n);
    const tax = parts.reduce((sum, item) => sum + item.tax, 0n);
    expect(tax >= 999n && tax <= 1_001n).toBe(true);
  });

  it('splits a bill payment across its lines, with GST only on the taxed line', () => {
    const items = settle(6_600n, [
      docLine(CODES.GSTP, 'expense', -10_000n, -1_000n),
      docLine(CODES.FREP, 'expense', -2_000n, 0n),
    ]);
    const result = bas(items, { basis: 'cash' });
    // Half of 110 + 20 = 130 paid: 55 taxed, 10 free (plus the cent left over).
    expect(items.reduce((sum, item) => sum - item.net - item.tax, 0n)).toBe(6_600n);
    expect(result.labels['1B']).toBe(5n);
    expect(result.labels.G11).toBe(66n);
  });

  it('pays only what is owed after a credit note, so GST follows the reduced price', () => {
    // Invoice 110 with a 22 credit note: 88 is paid in full.
    const items = settle(8_800n, [
      docLine(CODES.GST, 'income', 10_000n, 1_000n),
      docLine(CODES.GST, 'income', -2_000n, -200n),
    ]);
    const sales = bas(items, { basis: 'cash' });
    expect(sales.exact.gstOnSales).toBe(800n);
    expect(sales.labels.G1).toBe(88n);
  });

  it('works the GST share out once on what is owed after a credit note, not rounded per line', () => {
    const items = settle(50_000n, [
      docLine(CODES.GST, 'income', 100_000n, 10_000n),
      docLine(CODES.GST, 'income', -10_000n, -1_000n),
    ]);
    expect(items).toHaveLength(1);
    // 90 × 500 / 990 = 45.4545… → 45.45.
    expect(items[0]?.tax).toBe(4_545n);
    expect((items[0]?.net ?? 0n) + (items[0]?.tax ?? 0n)).toBe(50_000n);
  });

  it('takes a voided payment back off', () => {
    const items = settle(11_000n, [docLine(CODES.GST, 'income', 10_000n, 1_000n)], -1n);
    const result = bas(items, { basis: 'cash' });
    expect(items[0]?.tax).toBe(-1_000n);
    // GST owed back on sales is reported as a credit at 1B, never a negative 1A.
    expect([result.labels['1A'], result.labels['1B']]).toEqual([0n, 10n]);
  });

  it('never attributes more than the document is worth', () => {
    const items = settle(50_000n, [docLine(CODES.GST, 'income', 10_000n, 1_000n)]);
    expect(items.reduce((sum, item) => sum + item.net + item.tax, 0n)).toBe(11_000n);
  });
});

describe('what can be typed on a statement', () => {
  const draft = (manual: Record<string, string>) =>
    saveBasDraftSchema.safeParse({ periodKey: '2026-07-01_2026-09-30', manual });

  it('needs T8, T9 and T4 together to vary an instalment amount', () => {
    expect(draft({ t9: '1500' }).success).toBe(false);
    expect(draft({ t9: '1500', t8: '6000' }).success).toBe(false);
    expect(draft({ t9: '1500', t8: '6000', t4: '23' }).success).toBe(true);
  });

  it('needs a reason code for a varied rate, and only the form’s codes', () => {
    expect(draft({ t3: '3.5' }).success).toBe(false);
    expect(draft({ t3: '3.5', t4: '21' }).success).toBe(true);
    expect(draft({ t3: '3.5', t4: '99' }).success).toBe(false);
  });

  it('takes negative amounts only for the adjustments', () => {
    expect(draft({ g7: '-110.00' }).success).toBe(true);
    expect(draft({ w4: '-47' }).success).toBe(false);
  });
});
