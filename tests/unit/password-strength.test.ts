import { describe, expect, it } from 'vitest';

import { isGuessablePassword } from '@/lib/password-strength';

describe('passwords a guesser tries first', () => {
  it.each([
    'Password123!',
    'P@ssw0rd2026',
    'Welcome2026!!',
    'letmein12345',
    'qwertyuiop',
    '1234567890',
    'aaaaaaaaaaaa',
    'abcabcabcabc',
    '1q2w3e4r5t',
    'Meroidea2026',
    'Administrator1',
    '2026Summer!!',
  ])('refuses %s', (password) => {
    expect(isGuessablePassword(password)).toBe(true);
  });

  it.each([
    'correct-horse-staple-42',
    'harbour-cafe-password-1',
    'long-enough-1',
    'Kettle!Moss9Tram',
    'tea for two at 4',
    'zR8#kPq2vL',
  ])('allows %s', (password) => {
    expect(isGuessablePassword(password)).toBe(false);
  });

  it('refuses one built on the person’s own address', () => {
    expect(isGuessablePassword('morgan.lee-88', 'Morgan.Lee@example.com')).toBe(true);
    expect(isGuessablePassword('kettle-moss-88', 'morgan.lee@example.com')).toBe(false);
  });
});
