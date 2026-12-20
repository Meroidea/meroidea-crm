'use server';

import { authedAction } from '@/server/action';

import { dailySaleIdSchema, postDailySaleSchema, saveDailySaleSchema } from './schemas';
import { deleteDailySale, postDailySale, saveDailySale } from './service';

const PATHS = ['/sales', '/books'];

export const saveDailySaleAction = authedAction(
  { permission: 'sales.record', input: saveDailySaleSchema, revalidate: PATHS },
  (ctx, input) => saveDailySale(ctx, input),
);

export const deleteDailySaleAction = authedAction(
  { permission: 'sales.record', input: dailySaleIdSchema, revalidate: PATHS },
  (ctx, input) => deleteDailySale(ctx, input.id),
);

export const postDailySaleAction = authedAction(
  { permission: 'sales.record', input: postDailySaleSchema, revalidate: PATHS },
  (ctx, input) => postDailySale(ctx, input),
);
