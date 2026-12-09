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
