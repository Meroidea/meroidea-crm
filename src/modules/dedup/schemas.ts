import { z } from 'zod';

export const duplicateKindSchema = z.enum(['contact', 'organization']);

export const dismissDuplicateSchema = z.object({
  kind: duplicateKindSchema,
  firstId: z.uuid(),
  secondId: z.uuid(),
});
export type DismissDuplicateInput = z.infer<typeof dismissDuplicateSchema>;
