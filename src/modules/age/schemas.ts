import { z } from 'zod';

/** One real calendar day: 31 February is refused, not rolled into March. */
export const dateOfBirthSchema = z.object({
  dateOfBirth: z.iso
    .date('Enter your date of birth')
    .refine((value) => value >= '1900-01-01', 'Check the year')
    // A day's grace: it can already be tomorrow where the person is.
    .refine(
      (value) => value <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
      'A date of birth can’t be in the future',
    ),
});
