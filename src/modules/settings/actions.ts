'use server';

import { z } from 'zod';

import { authedAction } from '@/server/action';

import {
  addStageSchema,
  brandColorSchema,
  logoUploadSchema,
  setupChecklistSchema,
  memberRoleSchema,
  moveStagePositionSchema,
  nameSchema,
  toggleSchema,
  updateStageSchema,
  workspaceSchema,
} from './schemas';
import * as settingsService from './service';
import { businessDetailsSchema } from './business';
import { updateBusinessDetails, updateWorkspace } from './workspace';
import { removeLogo, setBrandColor, setSetupChecklistHidden, uploadLogo } from './branding';

const PATHS = ['/settings', '/pipeline', '/opportunities', '/dashboard'];

export const updateWorkspaceAction = authedAction(
  { permission: 'settings.manage', input: workspaceSchema, revalidate: ['/'] },
  (ctx, input) => updateWorkspace(ctx, input),
);
export const updateBusinessDetailsAction = authedAction(
  { permission: 'settings.manage', input: businessDetailsSchema, revalidate: ['/'] },
  (ctx, input) => updateBusinessDetails(ctx, input),
);
// Branding shows on every page, the sign-in page and emails, so everything is refreshed.
export const uploadLogoAction = authedAction(
  { permission: 'settings.manage', input: logoUploadSchema, revalidate: ['/'] },
  (ctx, input) => uploadLogo(ctx, input.file),
);
export const removeLogoAction = authedAction(
  { permission: 'settings.manage', input: z.object({}), revalidate: ['/'] },
  (ctx) => removeLogo(ctx),
);
export const setBrandColorAction = authedAction(
  { permission: 'settings.manage', input: brandColorSchema, revalidate: ['/'] },
  (ctx, input) => setBrandColor(ctx, input.color),
);
export const setSetupChecklistHiddenAction = authedAction(
  { permission: 'settings.manage', input: setupChecklistSchema, revalidate: ['/dashboard'] },
  (ctx, input) => setSetupChecklistHidden(ctx, input.hidden),
);
export const updateStageAction = authedAction(
  { permission: 'settings.manage', input: updateStageSchema, revalidate: PATHS },
  (ctx, input) => settingsService.updateStage(ctx, input),
);
export const addStageAction = authedAction(
  { permission: 'settings.manage', input: addStageSchema, revalidate: PATHS },
  (ctx, input) => settingsService.addStage(ctx, input.name, input.pipelineId),
);
export const moveStagePositionAction = authedAction(
  { permission: 'settings.manage', input: moveStagePositionSchema, revalidate: PATHS },
  (ctx, input) => settingsService.moveStagePosition(ctx, input),
);
export const toggleStageAction = authedAction(
  { permission: 'settings.manage', input: toggleSchema, revalidate: PATHS },
  (ctx, input) => settingsService.toggleStage(ctx, input),
);
export const addLeadSourceAction = authedAction(
  { permission: 'settings.manage', input: nameSchema, revalidate: ['/settings', '/contacts'] },
  (ctx, input) => settingsService.addLeadSource(ctx, input.name),
);
export const toggleLeadSourceAction = authedAction(
  { permission: 'settings.manage', input: toggleSchema, revalidate: ['/settings', '/contacts'] },
  (ctx, input) => settingsService.toggleLeadSource(ctx, input),
);
export const addLostReasonAction = authedAction(
  { permission: 'settings.manage', input: nameSchema, revalidate: ['/settings'] },
  (ctx, input) => settingsService.addLostReason(ctx, input.name),
);
export const toggleLostReasonAction = authedAction(
  { permission: 'settings.manage', input: toggleSchema, revalidate: ['/settings'] },
  (ctx, input) => settingsService.toggleLostReason(ctx, input),
);
export const changeMemberRoleAction = authedAction(
  { permission: 'users.manage', input: memberRoleSchema, revalidate: ['/settings'] },
  (ctx, input) => settingsService.changeMemberRole(ctx, input),
);
