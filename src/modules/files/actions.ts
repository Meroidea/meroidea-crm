'use server';

import { authedAction } from '@/server/action';

import {
  createDocumentSchema,
  documentIdSchema,
  downloadSchema,
  finishSaveSchema,
  finishUploadSchema,
  markEditingSchema,
  renameDocumentSchema,
  startSaveSchema,
  startUploadSchema,
} from './schemas';
import * as filesService from './service';

const PATHS = ['/documents', '/documents/bin'];
const manage = { permission: 'files.manage', revalidate: PATHS } as const;

export const startUploadAction = authedAction(
  { permission: 'files.manage', input: startUploadSchema },
  (ctx, input) => filesService.startUpload(ctx, input),
);
export const finishUploadAction = authedAction(
  { ...manage, input: finishUploadSchema },
  (ctx, input) => filesService.finishUpload(ctx, input),
);
export const renameDocumentAction = authedAction(
  { ...manage, input: renameDocumentSchema },
  (ctx, input) => filesService.renameDocument(ctx, input),
);
export const deleteDocumentAction = authedAction(
  { ...manage, input: documentIdSchema },
  (ctx, input) => filesService.deleteDocument(ctx, input.id),
);
export const restoreDocumentAction = authedAction(
  { ...manage, input: documentIdSchema },
  (ctx, input) => filesService.restoreDocument(ctx, input.id),
);
export const getDownloadUrlAction = authedAction(
  { permission: 'files.view', input: downloadSchema },
  (ctx, input) => filesService.getDownloadUrl(ctx, input),
);
export const createDocumentAction = authedAction(
  { ...manage, input: createDocumentSchema },
  (ctx, input) => filesService.createBlankDocument(ctx, input),
);
export const openForEditingAction = authedAction(
  { permission: 'files.view', input: documentIdSchema },
  (ctx, input) => filesService.openForEditing(ctx, input.id),
);
export const startSaveAction = authedAction(
  { permission: 'files.edit', input: startSaveSchema },
  (ctx, input) => filesService.startSave(ctx, input),
);
export const finishSaveAction = authedAction(
  { permission: 'files.edit', input: finishSaveSchema, revalidate: PATHS },
  (ctx, input) => filesService.finishSave(ctx, input),
);
export const markEditingAction = authedAction(
  { permission: 'files.edit', input: markEditingSchema },
  (ctx, input) => filesService.markEditing(ctx, input),
);
