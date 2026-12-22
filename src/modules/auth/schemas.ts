import { z } from 'zod';

export const signInSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
  /** The slug of the business's own sign-in page, when the person signed in there (ADR-113). */
  workspace: z.string().max(63).optional(),
});

export type SignInInput = z.infer<typeof signInSchema>;
