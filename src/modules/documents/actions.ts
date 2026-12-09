'use server';

import { authedAction } from '@/server/action';

import * as requestService from './request-service';
import {
  addRequirementSchema,
  createDocumentRequestSchema,
  decideRequirementSchema,
  documentRefSchema,
  documentTypeFieldsSchema,
  finishUploadSchema,
  revokeDocumentRequestSchema,
  startUploadSchema,
  syncChecklistSchema,
  updateDocumentTypeSchema,
  updateRequirementSchema,
} from './schemas';
import * as documentsService from './service';

// Record pages read their checklist fresh; these paths cover where it shows.
const RECORD_PATHS = ['/opportunities', '/contacts'];

export const addDocumentTypeAction = authedAction(
  { permission: 'settings.manage', input: documentTypeFieldsSchema, revalidate: ['/settings'] },
  (ctx, input) => documentsService.addDocumentType(ctx, input),
);
export const updateDocumentTypeAction = authedAction(
  { permission: 'settings.manage', input: updateDocumentTypeSchema, revalidate: ['/settings'] },
  (ctx, input) => documentsService.updateDocumentType(ctx, input),
);
export const syncChecklistAction = authedAction(
  { permission: 'documents.upload', input: syncChecklistSchema, revalidate: RECORD_PATHS },
  (ctx, input) => documentsService.syncChecklist(ctx, input),
);
export const addRequirementAction = authedAction(
  { permission: 'documents.upload', input: addRequirementSchema, revalidate: RECORD_PATHS },
  (ctx, input) => documentsService.addRequirement(ctx, input),
);
export const updateRequirementAction = authedAction(
  { permission: 'documents.upload', input: updateRequirementSchema, revalidate: RECORD_PATHS },
  (ctx, input) => documentsService.updateRequirement(ctx, input),
);
export const decideRequirementAction = authedAction(
  { permission: 'documents.verify', input: decideRequirementSchema, revalidate: RECORD_PATHS },
  (ctx, input) => documentsService.decideRequirement(ctx, input),
);
export const startDocumentUploadAction = authedAction(
  { permission: 'documents.upload', input: startUploadSchema },
  (ctx, input) => documentsService.startDocumentUpload(ctx, input),
);
export const finishDocumentUploadAction = authedAction(
  { permission: 'documents.upload', input: finishUploadSchema, revalidate: RECORD_PATHS },
  (ctx, input) => documentsService.finishDocumentUpload(ctx, input),
);
export const documentDownloadAction = authedAction(
  { permission: 'documents.view', input: documentRefSchema },
  (ctx, input) => documentsService.getDocumentDownloadUrl(ctx, input),
);
export const removeDocumentAction = authedAction(
  { permission: 'documents.delete', input: documentRefSchema, revalidate: RECORD_PATHS },
  (ctx, input) => documentsService.removeDocument(ctx, input),
);
export const createDocumentRequestAction = authedAction(
  { permission: 'documents.upload', input: createDocumentRequestSchema, revalidate: RECORD_PATHS },
  (ctx, input) => requestService.createDocumentRequest(ctx, input),
);
export const revokeDocumentRequestAction = authedAction(
  { permission: 'documents.upload', input: revokeDocumentRequestSchema, revalidate: RECORD_PATHS },
  (ctx, input) => requestService.revokeDocumentRequest(ctx, input),
);
