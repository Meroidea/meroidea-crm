import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { splitPlacement } from '@/components/ui/floating-hint';
import '@/lib/plain-errors';

const says = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues[0]?.message;

describe('what a form says when a rule has no wording of its own', () => {
  it('says how to fix it, never "invalid"', () => {
    expect(says(z.email(), 'nope')).toBe('Enter an email address like name@example.com');
    expect(says(z.url(), 'nope')).toBe('Enter a full web address, starting with https://');
    expect(says(z.uuid(), '')).toBe('Choose one from the list');
    expect(says(z.string(), undefined)).toBe('Fill this in to continue');
    expect(says(z.string().min(1), '')).toBe('Fill this in to continue');
    expect(says(z.string().min(10), 'short')).toBe('Use at least 10 characters');
    expect(says(z.string().max(3), 'long one')).toBe('Shorten this to 3 characters or fewer');
    expect(says(z.number(), 'x')).toBe('Enter a number');
    expect(says(z.number().min(1), 0)).toBe('Enter 1 or more');
    expect(says(z.number().positive(), 0)).toBe('Enter a number above 0');
    expect(says(z.number().max(1500), 2000)).toBe('Enter 1,500 or less');
    expect(says(z.array(z.string()).min(1), [])).toBe('Choose at least one');
    expect(says(z.enum(['a', 'b']), 'c')).toBe('Choose one of the options');
  });

  it('leaves wording written beside the rule alone', () => {
    expect(says(z.string().min(1, 'Enter the business name'), '')).toBe('Enter the business name');
  });
});

describe('splitPlacement', () => {
  it('puts what sizes and places the box on its holder, and the rest on the box', () => {
    expect(splitPlacement('mt-2 resize-y pl-8 sm:col-span-2 w-40 h-8 text-right')).toEqual({
      place: 'mt-2 sm:col-span-2 w-40',
      box: 'resize-y pl-8 h-8 text-right',
    });
    expect(splitPlacement(undefined)).toEqual({ place: '', box: '' });
  });
});
