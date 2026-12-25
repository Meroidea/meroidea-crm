/**
 * Passwords tried first by anyone guessing (ADR-143): the usual words dressed up with digits and
 * symbols ("Password123!"), keyboard runs, and one short pattern repeated. A length rule alone
 * lets all of these through. Pure, so the form and the server give the same answer.
 */
const COMMON_WORDS = new Set([
  'password',
  'passwort',
  'passcode',
  'mypassword',
  'newpassword',
  'yourpassword',
  'thepassword',
  'passwordpassword',
  'welcome',
  'welcometo',
  'letmein',
  'changeme',
  'iloveyou',
  'qwerty',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  'qazwsx',
  'qazwsxedc',
  'admin',
  'administrator',
  'superadmin',
  'root',
  'login',
  'master',
  'secret',
  'default',
  'test',
  'testing',
  'guest',
  'user',
  'staff',
  'manager',
  'summer',
  'winter',
  'autumn',
  'spring',
  'monday',
  'friday',
  'football',
  'baseball',
  'sunshine',
  'princess',
  'dragon',
  'monkey',
  'superman',
  'batman',
  'starwars',
  'trustno',
  'abc',
  'abcd',
  'abcdef',
  'australia',
  'sydney',
  'melbourne',
  'brisbane',
  'meroidea',
]);

const RUNS = [
  '01234567890123456789',
  '98765432109876543210',
  'abcdefghijklmnopqrstuvwxyz',
  'zyxwvutsrqponmlkjihgfedcba',
  'qwertyuiopasdfghjklzxcvbnm',
  '1qaz2wsx3edc4rfv5tgb6yhn7ujm',
  '1q2w3e4r5t6y7u8i9o0p',
];

const LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
};

const lettersOnly = (value: string) => value.replace(/[^a-z]/g, '');

/** True when the password is one a guesser would try early. `email` also rules out their address. */
export function isGuessablePassword(password: string, email?: string): boolean {
  const lower = password.toLowerCase();
  if (new Set(lower).size <= 3) return true;
  if (RUNS.some((run) => run.includes(lower))) return true;
  for (let size = 1; size <= lower.length / 2; size += 1) {
    if (lower.length % size === 0 && lower.slice(0, size).repeat(lower.length / size) === lower) {
      if (size <= 4) return true;
    }
  }
  // "P@ssw0rd2026!" is "password" once the digits around it go and the lookalikes are read back.
  const core = lower.replace(/^[^a-z@$]+|[^a-z@$]+$/g, '');
  const read = [...core].map((letter) => LOOKALIKES[letter] ?? letter).join('');
  if (COMMON_WORDS.has(lettersOnly(read)) || COMMON_WORDS.has(lettersOnly(lower))) return true;

  const name = email?.toLowerCase().split('@')[0] ?? '';
  return name.length >= 4 && lower.includes(name);
}
