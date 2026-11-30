import { describe, expect, it } from 'vitest';

import { buildTpar, gstInPayment, tparDueDate, type TparPayeeDetails } from '@/modules/books/tpar';

const payee = (name: string, extra: Partial<TparPayeeDetails> = {}): TparPayeeDetails => ({
  id: name,
  name,
  abn: '51824753556',
  addressLine1: '1 Example Street',
  suburb: 'Sydney',
  state: 'NSW',
  postcode: '2000',
  reportable: true,
  ...extra,
});

const pay = (
  payeeName: string,
  grossCents: number,
  gstCents: number,
  excluded: string | null = null,
) => ({
  source: 'bill' as const,
  sourceId: `${payeeName}-${grossCents}`,
  date: '2026-09-01',
  payeeName,
  grossCents,
  gstCents,
  excluded,
});

describe('the taxable payments annual report', () => {
  it('totals what each contractor was paid, with its GST, leaving out excluded payments', () => {
    const { rows, unsorted } = buildTpar(
      [
        pay('Spark Electrical', 110_000, 10_000),
        pay('spark  electrical ', 55_000, 5_000),
        pay('Spark Electrical', 22_000, 2_000, 'Materials only'),
        pay('Bunnings', 50_000, 4_545),
        pay('Office Rent Co', 330_000, 30_000),
      ],
      [payee('Spark Electrical'), payee('Office Rent Co', { reportable: false })],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ grossCents: 165_000, gstCents: 15_000, missing: [] });
    expect(rows[0]?.payments).toHaveLength(3);
    // Paid but not yet sorted into reportable or not.
    expect(unsorted).toEqual([{ name: 'Bunnings', grossCents: 50_000, payments: 1 }]);
  });

  it('says what a payee is missing', () => {
    const { rows } = buildTpar(
      [pay('No Details', 1_000, 0), pay('Bad Abn', 1_000, 0)],
      [
        payee('No Details', { abn: null, addressLine1: null }),
        payee('Bad Abn', { abn: '12345678901' }),
      ],
    );
    expect(rows.find((row) => row.payee.name === 'No Details')?.missing).toEqual([
      'ABN (or record tax withheld because none was quoted)',
      'Address',
    ]);
    expect(rows.find((row) => row.payee.name === 'Bad Abn')?.missing).toEqual(['A valid ABN']);
  });

  it('shares a bill’s GST across part payments, and is due 28 August', () => {
    expect(gstInPayment(55_000, 110_000, 10_000)).toBe(5_000);
    expect(gstInPayment(33_333, 110_000, 10_000)).toBe(3_030);
    // 28 August 2027 is a Saturday.
    expect(tparDueDate('2027-06-30')).toBe('2027-08-30');
    expect(tparDueDate('2026-06-30')).toBe('2026-08-28');
  });
});
