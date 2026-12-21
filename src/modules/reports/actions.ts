'use server';

import { authedAction } from '@/server/action';

import { askReportWithMeroAI } from './meroai';
import { reportAiInputSchema } from './schemas';

/** MeroAI on a report from the library (ADR-120). Access to the report is checked inside. */
export const askReportWithMeroAIAction = authedAction(
  { permission: 'ai.use', input: reportAiInputSchema, readOnly: true },
  (ctx, input) => askReportWithMeroAI(ctx, input),
);
