import { z } from 'zod';

/** What the command bar sends: the words typed, trimmed and capped like every list search. */
export const commandSearchSchema = z.object({
  q: z.string().trim().min(2).max(100),
});

export type CommandSearchInput = z.output<typeof commandSearchSchema>;
