import { describe, expect, it } from 'vitest';

import {
  effectiveWithholdingFrequency,
  statementFor,
  statementsBetween,
  type ScheduleSettings,
} from '@/modules/books/bas';

const base: ScheduleSettings = {
  gstRegistered: true,
  gstFrequency: 'quarterly',
  paygWithholding: true,
  withholdingFrequency: null,
  paygInstalments: 'none',
  instalmentFrequency: 'quarterly',
  fbtInstalments: false,
};

const brief = (settings: ScheduleSettings, from = '2026-07-01', to = '2026-12-31') =>
  statementsBetween(from, to, settings, 7)
    .reverse()
    .map((s) => ({
      form: s.form,
      period: `${s.start}..${s.end}`,
      gst: s.gst,
      w: s.withholdingFrom,
      i: s.instalments,
      due: s.dueDate,
    }));

describe('which statements a business lodges', () => {
  it('is one quarterly BAS with everything when everything is quarterly', () => {
    expect(brief({ ...base, paygInstalments: 'amount' })).toEqual([
      {
        form: 'bas',
        period: '2026-07-01..2026-09-30',
        gst: true,
        w: '2026-07-01',
        i: true,
        due: '2026-10-28',
      },
      {
        form: 'bas',
        period: '2026-10-01..2026-12-31',
        gst: true,
        w: '2026-10-01',
        i: true,
        due: '2027-03-01',
      },
    ]);
  });

  it('gives a quarterly GST reporter who withholds monthly an IAS for two months and a BAS for the third', () => {
    expect(
      brief(
        { ...base, withholdingFrequency: 'monthly', paygInstalments: 'amount' },
        '2026-07-01',
        '2026-09-30',
      ),
    ).toEqual([
      {
        form: 'ias',
        period: '2026-07-01..2026-07-31',
        gst: false,
        w: '2026-07-01',
        i: false,
        due: '2026-08-21',
      },
      {
        form: 'ias',
        period: '2026-08-01..2026-08-31',
        gst: false,
        w: '2026-08-01',
        i: false,
        due: '2026-09-21',
      },
      // The quarter's GST and instalment, and September's withholding only.
      {
        form: 'bas',
        period: '2026-07-01..2026-09-30',
        gst: true,
        w: '2026-09-01',
        i: true,
        due: '2026-10-28',
      },
    ]);
  });

  it('puts quarterly instalments on the last monthly BAS of each quarter, not every month', () => {
    const monthly = brief(
      { ...base, gstFrequency: 'monthly', paygInstalments: 'rate' },
      '2026-07-01',
      '2026-09-30',
    );
    expect(monthly.map((s) => [s.form, s.period, s.w, s.i])).toEqual([
      ['bas', '2026-07-01..2026-07-31', '2026-07-01', false],
      ['bas', '2026-08-01..2026-08-31', '2026-08-01', false],
      ['bas', '2026-09-01..2026-09-30', '2026-09-01', true],
    ]);
    const large = brief(
      { ...base, gstFrequency: 'monthly', paygInstalments: 'rate', instalmentFrequency: 'monthly' },
      '2026-07-01',
      '2026-08-31',
    );
    expect(large.every((s) => s.i)).toBe(true);
  });

  it('always reports withholding monthly with monthly GST', () => {
    expect(
      effectiveWithholdingFrequency({
        ...base,
        gstFrequency: 'monthly',
        withholdingFrequency: 'quarterly',
      }),
    ).toBe('monthly');
    expect(effectiveWithholdingFrequency({ ...base, paygWithholding: false })).toBeNull();
  });

  it('keeps withholding off the annual GST return: it goes on IASs', () => {
    const annual = brief({ ...base, gstFrequency: 'annual' }, '2026-04-01', '2026-06-30');
    expect(annual).toEqual([
      {
        form: 'bas',
        period: '2025-07-01..2026-06-30',
        gst: true,
        w: null,
        i: false,
        due: '2026-11-02',
      },
      {
        form: 'ias',
        period: '2026-04-01..2026-06-30',
        gst: false,
        w: '2026-04-01',
        i: false,
        due: '2026-07-28',
      },
    ]);
  });

  it('gives a business not registered for GST IASs only', () => {
    const ias = brief(
      { ...base, gstRegistered: false, withholdingFrequency: 'monthly', paygInstalments: 'amount' },
      '2026-07-01',
      '2026-09-30',
    );
    expect(ias.map((s) => [s.form, s.period, s.w, s.i])).toEqual([
      ['ias', '2026-07-01..2026-07-31', '2026-07-01', false],
      ['ias', '2026-08-01..2026-08-31', '2026-08-01', false],
      ['ias', '2026-07-01..2026-09-30', '2026-09-01', true],
    ]);
    expect(brief({ ...base, gstRegistered: false, paygWithholding: false })).toEqual([]);
  });

  it('puts FBT instalments on the quarter’s statement', () => {
    const fbt = statementsBetween(
      '2026-07-01',
      '2026-09-30',
      { ...base, paygWithholding: false, gstRegistered: false, fbtInstalments: true },
      7,
    );
    expect(fbt.map((s) => [s.form, s.start, s.end, s.fbt])).toEqual([
      ['ias', '2026-07-01', '2026-09-30', true],
    ]);
  });

  it('finds a statement by its period, and nothing for a period that is not one', () => {
    const settings = { ...base, withholdingFrequency: 'monthly' as const };
    expect(statementFor('2026-08-01', '2026-08-31', settings, 7)?.form).toBe('ias');
    expect(statementFor('2026-07-01', '2026-09-30', settings, 7)?.form).toBe('bas');
    expect(statementFor('2026-09-01', '2026-09-30', settings, 7)).toBeNull();
  });
});

describe('the settings form', () => {
  it('parses its own parsed values again, as the action does', async () => {
    const { basSettingsSchema } = await import('@/modules/books/schemas');
    const once = basSettingsSchema.parse({
      gstRegistered: true,
      gstFrequency: 'quarterly',
      gstBasis: 'accrual',
      reportingMethod: 'simpler',
      paygWithholding: true,
      paygWithholdingFrequency: '',
      paygInstalments: 'none',
      paygInstalmentFrequency: 'quarterly',
      instalmentAmount: '',
      instalmentRate: '',
      fuelTaxCredits: false,
      wineEqualisationTax: false,
      luxuryCarTax: false,
      fbtInstalments: false,
      lodgesThroughAgent: false,
    });
    expect(once).toMatchObject({
      paygWithholdingFrequency: null,
      instalmentAmount: null,
      instalmentRate: null,
    });
    expect(basSettingsSchema.parse(once)).toEqual(once);
  });
});
