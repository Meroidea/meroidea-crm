'use server';

import { authedAction } from '@/server/action';

import { searchEverything } from './queries';
import { commandSearchSchema } from './schemas';

/**
 * The command bar's search (ADR-115). No permission of its own: each kind of record is searched
 * only when the person may open it, inside the query.
 */
export const commandSearchAction = authedAction(
  { permission: null, input: commandSearchSchema, readOnly: true },
  (ctx, input) => searchEverything(ctx, input),
);
