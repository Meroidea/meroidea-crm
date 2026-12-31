'use server';

import { z } from 'zod';

import { authedAction } from '@/server/action';

import { markRead } from './service';

export const markNotificationsReadAction = authedAction(
  {
    permission: null,
    input: z.object({ ids: z.array(z.uuid()).min(1).max(100) }),
  },
  (ctx, input) => markRead(ctx, input.ids),
);
