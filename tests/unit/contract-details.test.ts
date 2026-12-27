import { describe, expect, it } from 'vitest';

import { EMPLOYMENT_TYPES, statementsFor, type EmploymentType } from '@/modules/hiring/compliance';
import {
  clausesFor,
  emptyDetails,
  fieldsFor,
  missingDetails,
  startingDetails,
  termRisks,
  type ContractDetails,
  type ContractShape,
} from '@/modules/hiring/contract-fields';
import { hasBlanks, parseContract, plainLines, plainText } from '@/modules/hiring/contract-format';
import { changeWording, type PayTerms } from '@/modules/hiring/pay-changes';
import { renderContract, shapeOf, type ContractData } from '@/modules/hiring/templates';

const data = (employmentType: EmploymentType, more: Partial<ContractData> = {}): ContractData => ({
  employerName: 'Example Cafe',
  employerLegalName: 'Example Holdings Pty Ltd',
  employerNumber: '51824753556',
  country: 'AU',
  employeeName: 'Sam Example',
  employmentType,
  positionTitle: 'Assistant',
  startDate: '2031-03-03',
  endDate: ['fixed_term', 'contractor'].includes(employmentType) ? '2031-12-31' : null,
  hoursPerWeek: { part_time: '20.00', full_time: '38.00' }[employmentType as string] ?? null,
  payBasis: 'hourly',
  payRate: '35.50',
  currency: 'AUD',
  awardName: employmentType === 'contractor' ? null : 'Example Award 2020',
  awardCode: employmentType === 'contractor' ? null : 'MA000002',
  classification: employmentType === 'contractor' ? null : 'Level 2',
  contractorAbn: employmentType === 'contractor' ? '51824753556' : null,
  probationMonths: null,
  statements: statementsFor('AU', employmentType),
  ...more,
});

const filled = (shape: ContractShape, start = emptyDetails(shape)): ContractDetails => ({
  ...start,
  fields: Object.fromEntries(
    fieldsFor(shape, start.clauses).map((field) => [field.key, `Given ${field.key}`]),
  ),
});

describe('contracts for every kind of employment', () => {
  it.each(EMPLOYMENT_TYPES)('%s: marks each gap, and has none left once filled', (type) => {
    const input = data(type);
    const shape = shapeOf(input);
    const missing = missingDetails(shape, emptyDetails(shape));
    expect(missing.length).toBeGreaterThan(0);
    const draft = renderContract(input);
    for (const field of missing) expect(draft).toContain(`[[${field.placeholder}]]`);

    const details = filled(shape);
    expect(missingDetails(shape, details)).toEqual([]);
    const done = renderContract({ ...input, details });
    expect(hasBlanks(done)).toBe(false);
    for (const key of Object.keys(details.fields))
      expect(done.toLowerCase()).toContain(key.toLowerCase());
    expect(done).not.toMatch(/undefined|null|NaN/);
    // Named by the registered name, with the trading name beside it.
    expect(done).toContain('Example Holdings Pty Ltd, trading as Example Cafe');
  });

  it('numbers clauses in order whatever is left out', () => {
    for (const clauses of [[], clausesFor(shapeOf(data('full_time'))).map((c) => c.key)]) {
      const body = renderContract({
        ...data('full_time'),
        details: { fields: {}, clauses, extra: [] },
      });
      const numbers = [...body.matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1]));
      expect(numbers).toEqual(numbers.map((_, index) => index + 1));
    }
  });

  it('gives permanent staff notice, leave and redundancy, and a contractor none of them', () => {
    const permanent = renderContract(data('full_time'));
    expect(permanent).toContain('More than 5 years: 4 weeks');
    expect(permanent).toContain('4 weeks of paid annual leave');
    expect(permanent).toContain('redundancy');
    const contractor = renderContract(data('contractor'));
    expect(contractor).not.toMatch(/annual leave|redundancy|superannuation at the rate/);
  });

  it('puts the agreed pattern in a part-time contract and asks for salary terms under an award', () => {
    const partTime = shapeOf(data('part_time'));
    expect(missingDetails(partTime, emptyDetails(partTime)).map((f) => f.key)).toContain(
      'workPattern',
    );
    const salaried = shapeOf(data('full_time', { payBasis: 'annual' }));
    expect(missingDetails(salaried, emptyDetails(salaried)).map((f) => f.key)).toEqual(
      expect.arrayContaining(['salaryCovers', 'salaryMethod', 'salaryHours']),
    );
    const free = shapeOf(data('full_time', { payBasis: 'annual', awardCode: null }));
    expect(fieldsFor(free, []).map((f) => f.key)).not.toContain('salaryCovers');
  });

  it('never tries to keep pay secret or limit where someone works next', () => {
    for (const type of EMPLOYMENT_TYPES) {
      const shape = shapeOf(data(type));
      const everything = filled(shape, {
        ...emptyDetails(shape),
        clauses: clausesFor(shape).map((clause) => clause.key),
      });
      expect(renderContract({ ...data(type), details: everything })).not.toMatch(
        /non-?compete|restraint|keep your pay confidential/i,
      );
    }
  });
});

describe('text a business types', () => {
  it('can’t become a heading, a table row or a gap', () => {
    expect(plainText('## Fake [[gap]] | row')).toBe('Fake gap, row');
    expect(plainLines('- one\n\n  • two \n# three')).toEqual(['one', 'two', 'three']);
    const input = data('casual');
    const details = filled(shapeOf(input));
    details.extra = [{ heading: '# Uniform', text: 'Wear black.\n\n## 99. Fake clause' }];
    const blocks = parseContract(renderContract({ ...input, details }));
    const headings = blocks.flatMap((block) => (block.kind === 'heading' ? [block.text] : []));
    expect(headings.some((heading) => /^\d+\. Uniform$/.test(heading))).toBe(true);
    expect(headings).not.toContain('99. Fake clause');
  });

  it('is checked for terms the law does not allow', () => {
    expect(termRisks('You must not discuss your pay with anyone')).toHaveLength(1);
    expect(termRisks('Non-compete: 12 months within 5 km')).toHaveLength(1);
    expect(termRisks('The cost of breakages is deducted from wages')).toHaveLength(1);
    expect(termRisks('Your rate includes super')).toHaveLength(0);
    expect(termRisks('Superannuation is included in your rate')).toHaveLength(1);
    expect(termRisks('Your first shift is an unpaid trial')).toHaveLength(1);
    expect(termRisks('Please wear black shoes')).toEqual([]);
  });
});

describe('starting from earlier contracts', () => {
  const shape = shapeOf(data('part_time'));
  const earlier = filled(shape, { ...emptyDetails(shape), clauses: ['policies'] });
  earlier.extra = [{ heading: 'Private', text: 'Agreed with one person' }];

  it('carries what belongs to the position, never what was one person’s', () => {
    const start = startingDetails(shape, { samePosition: earlier, latest: earlier });
    expect(start.fields.duties).toBe('Given duties');
    expect(start.fields.workPattern).toBeUndefined();
    expect(start.clauses).toEqual(['policies']);
    expect(start.extra).toEqual([]);
  });

  it('carries only what is true of the whole business to a new position', () => {
    const start = startingDetails(shape, { samePosition: null, latest: earlier });
    expect(start.fields.workLocation).toBe('Given workLocation');
    expect(start.fields.duties).toBeUndefined();
    expect(start.fields.reportsTo).toBeUndefined();
  });
});

describe('a change to pay conditions', () => {
  const terms: PayTerms = {
    employmentType: 'casual',
    positionTitle: 'Assistant',
    endDate: null,
    hoursPerWeek: null,
    payBasis: 'hourly',
    payRate: '35.50',
    currency: 'AUD',
    awardCode: 'MA000002',
    awardName: 'Example Award 2020',
    classification: 'Level 2',
  };
  it('needs the agreed pattern when someone becomes part-time', () => {
    const after: PayTerms = { ...terms, employmentType: 'part_time', hoursPerWeek: '20.00' };
    const write = (details: ContractDetails | null) =>
      changeWording({
        employerName: 'Example Cafe',
        employeeName: 'Sam Example',
        startDate: '2031-07-07',
        before: terms,
        after,
        reason: 'Regular hours',
        statements: [],
        details,
      });
    expect(hasBlanks(write(null))).toBe(true);
    const done = write({
      fields: { workPattern: 'Monday 9 am to 2 pm\nTuesday 9 am to 2 pm' },
      clauses: [],
      extra: [],
    });
    expect(hasBlanks(done)).toBe(false);
    expect(done).toContain('- Monday 9 am to 2 pm\n- Tuesday 9 am to 2 pm');
  });
});
