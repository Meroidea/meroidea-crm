import { z } from 'zod';

const optionalId = z
  .union([z.literal(''), z.uuid()])
  .optional()
  .nullable()
  .transform((value) => value || null);

const optionalDate = z
  .union([z.literal(''), z.iso.date('Use a valid date')])
  .optional()
  .nullable()
  .transform((value) => value || null);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => value || null);

export const documentTypeFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Give it a name').max(100),
  description: optionalText(500),
  level: z.enum(['contact', 'opportunity', 'item']),
  pipelineId: optionalId,
  isRequired: z.boolean().default(false),
  isSensitive: z.boolean().default(true),
});
export type DocumentTypeFields = z.infer<typeof documentTypeFieldsSchema>;

export const updateDocumentTypeSchema = documentTypeFieldsSchema.extend({
  id: z.uuid(),
  isActive: z.boolean(),
});
export type UpdateDocumentTypeInput = z.infer<typeof updateDocumentTypeSchema>;

/**
 * Which record a checklist action is seen from. A contact-level requirement shown on an
 * opportunity is reached through that opportunity: anyone who may see the opportunity may see
 * its person's documents (docs/permissions.md).
 */
const viaSchema = { viaOpportunityId: optionalId };

export const checklistTargetSchema = z
  .object({ opportunityId: optionalId, contactId: optionalId })
  .refine((value) => (value.opportunityId === null) !== (value.contactId === null), {
    message: 'Choose one record',
  });

export const addRequirementSchema = z.object({
  documentTypeId: z.uuid('Choose a document type'),
  contactId: optionalId,
  opportunityId: optionalId,
  opportunityItemId: optionalId,
  ...viaSchema,
});
export type AddRequirementInput = z.infer<typeof addRequirementSchema>;

export const syncChecklistSchema = z.object({ opportunityId: z.uuid() });

export const updateRequirementSchema = z.object({
  id: z.uuid(),
  expiresOn: optionalDate,
  dueDate: optionalDate,
  notes: optionalText(2000),
  ...viaSchema,
});
export type UpdateRequirementInput = z.infer<typeof updateRequirementSchema>;

export const decideRequirementSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(['verified', 'rejected', 'waived', 'pending']),
    reason: optionalText(500),
    ...viaSchema,
  })
  .refine((value) => value.status !== 'rejected' || value.reason !== null, {
    message: 'Say why it was rejected',
    path: ['reason'],
  });
export type DecideRequirementInput = z.infer<typeof decideRequirementSchema>;

/**
 * A file goes either onto a requirement or loose onto a contact or opportunity. The browser
 * names only the record; the server chooses the path.
 */
export const startUploadSchema = z.object({
  requirementId: optionalId,
  contactId: optionalId,
  opportunityId: optionalId,
  fileName: z.string().trim().min(1).max(500),
  sizeBytes: z.number().int().positive(),
  ...viaSchema,
});
export type StartUploadInput = z.infer<typeof startUploadSchema>;

export const finishUploadSchema = startUploadSchema.omit({ sizeBytes: true }).extend({
  path: z.string().min(1).max(300),
});
export type FinishUploadInput = z.infer<typeof finishUploadSchema>;

export const documentRefSchema = z.object({ id: z.uuid(), ...viaSchema });
export type DocumentRef = z.infer<typeof documentRefSchema>;

/** Checklists across records (ADR-106): which list, one document type, and the page cursor. */
export const WORKLIST_VIEWS = ['overdue', 'chase', 'verify', 'expiring', 'expired'] as const;
export type WorklistView = (typeof WORKLIST_VIEWS)[number];
export const worklistFiltersSchema = z.object({
  view: z.enum(WORKLIST_VIEWS).catch('chase'),
  typeId: z.uuid().optional().catch(undefined),
  cursor: z.string().max(120).optional().catch(undefined),
});
export type WorklistFilters = z.infer<typeof worklistFiltersSchema>;

/** Asking the customer for documents through a link (ADR-106 §16). */
export const REQUEST_LINK_DAYS = [7, 14, 30] as const;
export const MAX_REQUESTED_DOCUMENTS = 20;
export const createDocumentRequestSchema = z.object({
  contactId: optionalId,
  opportunityId: optionalId,
  requirementIds: z
    .array(z.uuid())
    .min(1, 'Choose at least one document')
    .max(MAX_REQUESTED_DOCUMENTS)
    .transform((ids) => [...new Set(ids)]),
  message: optionalText(1000),
  days: z.coerce
    .number()
    .refine((value) => (REQUEST_LINK_DAYS as readonly number[]).includes(value), {
      message: 'Choose how long the link stays open',
    }),
  /** Email it to the customer, or show it to the sender to pass on another way. */
  delivery: z.enum(['email', 'link']),
});
export type CreateDocumentRequestInput = z.infer<typeof createDocumentRequestSchema>;

export const revokeDocumentRequestSchema = z.object({ id: z.uuid(), ...viaSchema });
export type RevokeDocumentRequestInput = z.infer<typeof revokeDocumentRequestSchema>;

/** A customer link's secret: 32 random bytes, base64url. Checked before any lookup. */
export const requestTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const customerUploadStartSchema = z.object({
  token: requestTokenSchema,
  requirementId: z.uuid(),
  fileName: z.string().trim().min(1).max(500),
  sizeBytes: z.number().int().positive(),
  /** Left empty by people; filled by form-filling scripts. */
  website: z.string().max(200).optional(),
});
export type CustomerUploadStart = z.infer<typeof customerUploadStartSchema>;

export const customerUploadFinishSchema = customerUploadStartSchema
  .omit({ sizeBytes: true, website: true })
  .extend({ path: z.string().min(1).max(300) });
export type CustomerUploadFinish = z.infer<typeof customerUploadFinishSchema>;
