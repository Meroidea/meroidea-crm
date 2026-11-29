import { describe, expect, it } from 'vitest';

import {
  employmentBasisFor,
  isTaxTreatmentCode,
  isValidAbn,
  isValidTfn,
  payslipTotals,
  regularTaxTreatment,
  suggestAllowanceType,
  superGuaranteeCents,
} from '@/modules/payroll/stp';

describe('identifiers', () => {
  it('checks a TFN with the ATO weighting', () => {
    // The ATO's published example TFN and its neighbours.
    expect(isValidTfn('123 456 782')).toBe(true);
    expect(isValidTfn('123456789')).toBe(false);
    expect(isValidTfn('12345678')).toBe(false);
    expect(isValidTfn('abc')).toBe(false);
  });

  it('checks an ABN with the ABR weighting', () => {
    // The ABR's worked example: 51 824 753 556.
    expect(isValidAbn('51 824 753 556')).toBe(true);
    expect(isValidAbn('51 824 753 557')).toBe(false);
    expect(isValidAbn('1234')).toBe(false);
  });
});

describe('tax treatment', () => {
  it('builds a regular employee’s code from the declaration', () => {
    const base = {
      hasTfn: true,
      taxResident: true,
      claimsTaxFreeThreshold: true,
      hasStudyLoan: false,
    };
    expect(regularTaxTreatment(base)).toBe('RTXXXX');
    expect(
      regularTaxTreatment({ ...base, claimsTaxFreeThreshold: false, hasStudyLoan: true }),
    ).toBe('RNSXXX');
  });

  it('leaves foreign residents, no TFN and incomplete declarations to a person', () => {
    const base = {
      hasTfn: true,
      taxResident: true,
      claimsTaxFreeThreshold: true,
      hasStudyLoan: false,
    };
    expect(regularTaxTreatment({ ...base, taxResident: false })).toBeNull();
    expect(regularTaxTreatment({ ...base, hasTfn: false })).toBeNull();
    expect(regularTaxTreatment({ ...base, claimsTaxFreeThreshold: null })).toBeNull();
  });

  it('accepts only well-formed codes', () => {
    expect(isTaxTreatmentCode('RTXXXX')).toBe(true);
    expect(isTaxTreatmentCode('FFXXXX')).toBe(true);
    expect(isTaxTreatmentCode('RTZXXX')).toBe(false);
    expect(isTaxTreatmentCode('RT')).toBe(false);
  });

  it('maps contract types to the STP employment basis', () => {
    expect(employmentBasisFor('full_time')).toBe('F');
    expect(employmentBasisFor('part_time')).toBe('P');
    expect(employmentBasisFor('casual')).toBe('C');
    expect(employmentBasisFor('contractor')).toBe('N');
    expect(employmentBasisFor('fixed_term')).toBeNull();
  });
});

describe('allowance categories', () => {
  it('suggests the usual ATO category from an allowance’s name', () => {
    expect(suggestAllowanceType('Laundry allowance')).toBe('LD');
    expect(suggestAllowanceType('Tool allowance — cook')).toBe('TD');
    expect(suggestAllowanceType('Meal allowance (overtime)')).toBe('MD');
    expect(suggestAllowanceType('Vehicle allowance per km')).toBe('CD');
    expect(suggestAllowanceType('First aid allowance')).toBe('QN');
    expect(suggestAllowanceType('Split shift allowance')).toBe('KN');
    expect(suggestAllowanceType('Uniform allowance')).toBe('OD');
  });
});

describe('payslip totals', () => {
  it('takes salary sacrifice off before tax and deductions after it', () => {
    const totals = payslipTotals([
      { role: 'earning', cents: 100_000, superable: true },
      { role: 'earning', cents: 20_000, superable: false },
      { role: 'salary_sacrifice', cents: 10_000, superable: false, code: 'S' },
      { role: 'salary_sacrifice', cents: 5_000, superable: false, code: 'O' },
      { role: 'deduction', cents: 2_500, superable: false },
    ]);
    expect(totals).toEqual({
      grossCents: 120_000,
      sacrificeSuperCents: 10_000,
      sacrificeOtherCents: 5_000,
      taxableCents: 105_000,
      postTaxCents: 2_500,
      superableCents: 100_000,
    });
  });

  it('works super out on superable earnings, half up to the cent', () => {
    expect(superGuaranteeCents(100_000, '12')).toBe(12_000);
    expect(superGuaranteeCents(12_345, '12')).toBe(1_481);
    expect(superGuaranteeCents(12_345, '11.5')).toBe(1_420);
  });

  it('refuses negative or fractional cents', () => {
    expect(() => payslipTotals([{ role: 'earning', cents: -1, superable: true }])).toThrow();
    expect(() => payslipTotals([{ role: 'earning', cents: 1.5, superable: true }])).toThrow();
  });
});
