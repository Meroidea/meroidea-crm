import { z } from 'zod';

import { MAX_DOCUMENT_BYTES } from './formats';

const folder = z
  .string()
  .trim()
  .max(80)
  .nullish()
  .transform((value) => value || null);

/** A file the server stored in this business's library (checked again against the business). */
const libraryPath = z
  .string()
  .regex(/^[0-9a-f-]{36}\/library\/[0-9a-f-]{36}\.(docx|xlsx|pptx|pdf)$/);

export const startUploadSchema = z.object({
  fileName: z.string().trim().min(3).max(260),
  sizeBytes: z
    .number()
    .int()
    .positive('That file is empty')
    .max(MAX_DOCUMENT_BYTES, 'Files can be up to 15 MB'),
});

export const finishUploadSchema = z.object({
  /** The path handed out by startUpload; checked again against the caller's business. */
  path: libraryPath,
  fileName: z.string().trim().min(3).max(260),
  folder,
});

export const createDocumentSchema = z.object({
  kind: z.enum(['docx', 'xlsx', 'pptx']),
  name: z.string().trim().min(1, 'Give the document a name').max(200),
  folder,
});

export const startSaveSchema = z.object({
  id: z.uuid(),
  sizeBytes: z
    .number()
    .int()
    .positive()
    .max(MAX_DOCUMENT_BYTES, 'The document is now larger than 15 MB, so it cannot be saved here'),
});

export const finishSaveSchema = z.object({
  id: z.uuid(),
  path: libraryPath,
  /** The version the editor holds; a save over someone else's newer version is refused. */
  fromVersion: z.number().int().positive(),
  /** Made by the editing page when it opens; one session keeps one version (ADR-108). */
  session: z.uuid(),
  /** Save as the newest version even though someone saved in between. */
  force: z.boolean().optional(),
});

export const markEditingSchema = z.object({ id: z.uuid(), open: z.boolean() });

export const renameDocumentSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, 'Give the document a name').max(200),
  folder,
});

export const documentIdSchema = z.object({ id: z.uuid() });
export const downloadSchema = z.object({
  id: z.uuid(),
  version: z.number().int().positive().optional(),
});

export const documentFiltersSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  type: z.enum(['docx', 'xlsx', 'pptx', 'pdf']).optional().catch(undefined),
  folder: z.string().trim().max(80).optional().catch(undefined),
  cursor: z.string().max(500).optional().catch(undefined),
});

export type DocumentFilters = z.output<typeof documentFiltersSchema>;

export const binFiltersSchema = z.object({
  view: z.enum(['bin', 'removed']).catch('bin'),
  cursor: z.string().max(500).optional().catch(undefined),
});

export type BinFilters = z.output<typeof binFiltersSchema>;
