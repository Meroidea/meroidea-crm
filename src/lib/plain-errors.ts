import { z } from 'zod';

/**
 * What a form says when a rule has no wording of its own (ADR-145): always what to do, never
 * "Invalid input". A message written beside the rule wins over these.
 */
const FORMATS: Record<string, string> = {
  email: 'Enter an email address like name@example.com',
  url: 'Enter a full web address, starting with https://',
  uuid: 'Choose one from the list',
  guid: 'Choose one from the list',
  date: 'Choose a date',
  time: 'Enter a time, such as 9:00',
  datetime: 'Choose a date and time',
};

const amount = (value: unknown) => Number(value).toLocaleString('en-AU');

export function plainError(issue: z.core.$ZodRawIssue): string | undefined {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined || issue.input === null || issue.input === '') {
        return 'Fill this in to continue';
      }
      if (issue.expected === 'number' || issue.expected === 'int') return 'Enter a number';
      if (issue.expected === 'date') return 'Choose a date';
      return 'Check this and enter it again';
    case 'invalid_value':
    case 'invalid_union':
      return issue.input === undefined || issue.input === null || issue.input === ''
        ? 'Choose an option to continue'
        : 'Choose one of the options';
    case 'invalid_format':
      return FORMATS[issue.format] ?? 'Check how this is written and try again';
    case 'too_small':
      if (issue.origin === 'string') {
        return Number(issue.minimum) <= 1
          ? 'Fill this in to continue'
          : `Use at least ${amount(issue.minimum)} characters`;
      }
      if (issue.origin === 'array' || issue.origin === 'set') {
        return Number(issue.minimum) <= 1
          ? 'Choose at least one'
          : `Choose at least ${amount(issue.minimum)}`;
      }
      if (issue.origin === 'number' || issue.origin === 'int') {
        return issue.inclusive === false
          ? `Enter a number above ${amount(issue.minimum)}`
          : `Enter ${amount(issue.minimum)} or more`;
      }
      return 'Choose a later date';
    case 'too_big':
      if (issue.origin === 'string') {
        return `Shorten this to ${amount(issue.maximum)} characters or fewer`;
      }
      if (issue.origin === 'array' || issue.origin === 'set') {
        return `Choose ${amount(issue.maximum)} or fewer`;
      }
      if (issue.origin === 'number' || issue.origin === 'int') {
        return issue.inclusive === false
          ? `Enter a number below ${amount(issue.maximum)}`
          : `Enter ${amount(issue.maximum)} or less`;
      }
      return 'Choose an earlier date';
    case 'not_multiple_of':
      return `Use steps of ${amount(issue.divisor)}`;
    default:
      return undefined;
  }
}

z.config({ customError: plainError });
