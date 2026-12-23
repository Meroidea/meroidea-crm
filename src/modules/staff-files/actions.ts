'use server';

import { authedAction } from '@/server/action';

import {
  addNoteSchema,
  saveAvailabilitySchema,
  saveStaffDocumentSchema,
  staffDocumentIdSchema,
  startStaffUploadSchema,
  updateStaffDocumentSchema,
} from './schemas';
import * as staffFiles from './service';

const PATHS = ['/staff', '/settings/profile'];
const manage = { permission: 'employees.manage', revalidate: PATHS } as const;

// The next three also serve a person's own documents, so the service decides whose file it is
// and whether they may touch it.
export const startStaffUploadAction = authedAction(
  { permission: null, input: startStaffUploadSchema, readOnly: true },
  (ctx, input) => staffFiles.startStaffUpload(ctx, input),
);
export const saveStaffDocumentAction = authedAction(
  { permission: null, input: saveStaffDocumentSchema, revalidate: PATHS },
  (ctx, input) => staffFiles.saveStaffDocument(ctx, input),
);
export const staffDocumentUrlAction = authedAction(
  { permission: null, input: staffDocumentIdSchema, readOnly: true },
  (ctx, input) => staffFiles.getStaffDocumentUrl(ctx, input.id),
);

export const updateStaffDocumentAction = authedAction(
  { ...manage, input: updateStaffDocumentSchema },
  (ctx, input) => staffFiles.updateStaffDocument(ctx, input),
);
export const checkStaffDocumentAction = authedAction(
  { ...manage, input: staffDocumentIdSchema },
  (ctx, input) => staffFiles.checkStaffDocument(ctx, input.id),
);
export const removeStaffDocumentAction = authedAction(
  { ...manage, input: staffDocumentIdSchema },
  (ctx, input) => staffFiles.removeStaffDocument(ctx, input.id),
);
export const addStaffNoteAction = authedAction({ ...manage, input: addNoteSchema }, (ctx, input) =>
  staffFiles.addStaffNote(ctx, input),
);
export const removeStaffNoteAction = authedAction(
  { ...manage, input: staffDocumentIdSchema },
  (ctx, input) => staffFiles.removeStaffNote(ctx, input.id),
);
export const saveAvailabilityAction = authedAction(
  { ...manage, input: saveAvailabilitySchema },
  (ctx, input) => staffFiles.saveAvailability(ctx, input),
);
