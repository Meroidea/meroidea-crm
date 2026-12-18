'use server';

import { authedAction } from '@/server/action';

import { automationIdSchema, saveAutomationSchema, setAutomationActiveSchema } from './schemas';
import * as automationService from './service';

const PATHS = ['/settings', '/settings/automations'];
const manage = { permission: 'automations.manage' as const, revalidate: PATHS };

export const saveAutomationAction = authedAction(
  { ...manage, input: saveAutomationSchema },
  (ctx, input) => automationService.saveAutomation(ctx, input),
);
export const setAutomationActiveAction = authedAction(
  { ...manage, input: setAutomationActiveSchema },
  (ctx, input) => automationService.setAutomationActive(ctx, input),
);
export const deleteAutomationAction = authedAction(
  { ...manage, input: automationIdSchema },
  (ctx, input) => automationService.deleteAutomation(ctx, input.id),
);
