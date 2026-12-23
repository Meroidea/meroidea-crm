import { describe, expect, it } from 'vitest';

import { ageOn } from '@/lib/age';
import { dateOfBirthSchema } from '@/modules/age/schemas';
import { createBusinessSchema, setMinimumAgeSchema } from '@/modules/platform/schemas';

describe('ageOn', () => {
  it('counts a birthday from the day itself, not the day before', () => {
    expect(ageOn('2010-12-23', '2026-12-22')).toBe(15);
    expect(ageOn('2010-12-23', '2026-12-23')).toBe(16);
  });

  it('gives someone born on 29 February their birthday on 1 March in other years', () => {
    expect(ageOn('2008-02-29', '2025-02-28')).toBe(16);
    expect(ageOn('2008-02-29', '2025-03-01')).toBe(17);
  });

  it('has no answer for something that is not a date', () => {
    expect(ageOn('', '2026-12-23')).toBeNull();
  });
});

describe('the date of birth asked for', () => {
  const ok = (dateOfBirth: string) => dateOfBirthSchema.safeParse({ dateOfBirth }).success;

  it('takes a real day and refuses an impossible, ancient or future one', () => {
    expect(ok('1990-05-17')).toBe(true);
    for (const value of ['', '17/05/1990', '2010-02-31', '1899-12-31', '2999-01-01']) {
      expect(ok(value), value).toBe(false);
    }
  });
});

describe('a business’s minimum age', () => {
  const tenantId = '7b1f3f0e-2f2f-4c55-9d3e-0d5a3c1c0001';
  const parse = (minimumUserAge: string) =>
    setMinimumAgeSchema.safeParse({ tenantId, minimumUserAge });

  it('is never under 16, whoever asks', () => {
    expect(parse('16').success).toBe(true);
    expect(parse('18').data?.minimumUserAge).toBe(18);
    for (const value of ['15', '0', '-16', '16.5', '100', 'x', '']) {
      expect(parse(value).success, value).toBe(false);
    }
  });

  it('starts at 16 when onboarding does not say', () => {
    expect(createBusinessSchema.shape.minimumUserAge.parse(undefined)).toBe(16);
  });
});
