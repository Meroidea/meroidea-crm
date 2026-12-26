'use server';

import { authedAction } from '@/server/action';

import {
  approveEmailSchema,
  automationIdSchema,
  declineEmailSchema,
  saveAutomationSchema,
  setAutomationActiveSchema,
} from './schemas';
import * as automationService from './service';

const PATHS = ['/automations'];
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

/** Emails waiting for an OK (ADR-148). */
export const approveEmailAction = authedAction(
  { ...manage, input: approveEmailSchema },
  (ctx, input) => automationService.approveEmail(ctx, input),
);
export const declineEmailAction = authedAction(
  { ...manage, input: declineEmailSchema },
  (ctx, input) => automationService.declineEmail(ctx, input.runId),
);
