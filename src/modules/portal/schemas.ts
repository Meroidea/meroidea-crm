import { z } from 'zod';

/** 32 random bytes, base64url: the whole of a portal link's secret. */
export const portalTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const PORTAL_LINK_DAYS = ['7', '30', '90'] as const;

export const createPortalLinkSchema = z
  .object({
    contactId: z
      .union([z.literal(''), z.null(), z.uuid()])
      .optional()
      .transform((value) => value || null),
    opportunityId: z
      .union([z.literal(''), z.null(), z.uuid()])
      .optional()
      .transform((value) => value || null),
    days: z.enum(PORTAL_LINK_DAYS).transform(Number),
    delivery: z.enum(['email', 'copy']),
  })
  .refine((value) => value.contactId !== null || value.opportunityId !== null, {
    message: 'Choose who the link is for',
  });

export const portalLinkIdSchema = z.object({ id: z.uuid() });

export const quoteDecisionSchema = z
  .object({
    token: portalTokenSchema,
    quoteId: z.uuid(),
    decision: z.enum(['accept', 'decline']),
    name: z.string().trim().min(2, 'Type your full name').max(120),
    note: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((value) => value || null),
    /** Left empty by people; filled by form-filling scripts. */
    website: z.string().max(200).optional(),
  })
  .refine((value) => value.decision === 'decline' || value.note === null, {
    path: ['note'],
    message: 'A note goes with declining only',
  });

/** A file for one checklist item of one live document request, as on the upload page. */
export const portalUploadStartSchema = z.object({
  token: portalTokenSchema,
  requestId: z.uuid(),
  requirementId: z.uuid(),
  fileName: z.string().trim().min(1).max(500),
  sizeBytes: z.number().int().positive(),
  /** Left empty by people; filled by form-filling scripts. */
  website: z.string().max(200).optional(),
});
export const portalUploadFinishSchema = portalUploadStartSchema
  .omit({ sizeBytes: true, website: true })
  .extend({ path: z.string().min(1).max(300) });

export type PortalUploadStart = z.infer<typeof portalUploadStartSchema>;
export type PortalUploadFinish = z.infer<typeof portalUploadFinishSchema>;
export type CreatePortalLinkInput = z.output<typeof createPortalLinkSchema>;
export type QuoteDecisionInput = z.output<typeof quoteDecisionSchema>;
