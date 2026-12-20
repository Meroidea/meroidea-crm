'use server';

import { z } from 'zod';

import { authedAction } from '@/server/action';

import { createCalendarFeed, revokeCalendarFeed } from './service';

// A calendar link is the person's own: anyone signed in may make or stop theirs. The service
// refuses when they have neither tasks nor shifts.
export const createCalendarFeedAction = authedAction(
  { permission: null, input: z.object({}), revalidate: ['/my-day'] },
  (ctx) => createCalendarFeed(ctx),
);

export const revokeCalendarFeedAction = authedAction(
  { permission: null, input: z.object({}), revalidate: ['/my-day'] },
  (ctx) => revokeCalendarFeed(ctx),
);
