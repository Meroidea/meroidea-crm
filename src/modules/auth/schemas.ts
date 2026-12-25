import { z } from 'zod';

export const signInSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
  /** The slug of the business's own sign-in page, when the person signed in there (ADR-113). */
  workspace: z.string().max(63).optional(),
});

export type SignInInput = z.infer<typeof signInSchema>;

/** Six digits from an authenticator app; apps show them with a space in the middle. */
export const twoStepCodeSchema = z.object({
  code: z
    .string()
    .transform((value) => value.replace(/\s/g, ''))
    .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6 digits from your app')),
});
