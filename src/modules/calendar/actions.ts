'use server';

import { z } from 'zod';

import { authedAction } from '@/server/action';

import { deleteCalendarEntry, saveCalendarEntry } from './entries-service';
import { calendarEntryIdSchema, calendarEntrySchema } from './schemas';
import { createCalendarFeed, revokeCalendarFeed } from './service';

const PATHS = ['/calendar', '/my-day'];

export const saveCalendarEntryAction = authedAction(
  { permission: 'calendar.create', input: calendarEntrySchema, revalidate: PATHS },
  (ctx, input) => saveCalendarEntry(ctx, input),
);

export const deleteCalendarEntryAction = authedAction(
  { permission: 'calendar.create', input: calendarEntryIdSchema, revalidate: PATHS },
  (ctx, input) => deleteCalendarEntry(ctx, input.id),
);

// A calendar link is the person's own: anyone signed in may make or stop theirs. The service
// refuses when they have no tasks, shifts or calendar to put in it.
export const createCalendarFeedAction = authedAction(
  { permission: null, input: z.object({}), revalidate: PATHS },
  (ctx) => createCalendarFeed(ctx),
);

export const revokeCalendarFeedAction = authedAction(
  { permission: null, input: z.object({}), revalidate: PATHS },
  (ctx) => revokeCalendarFeed(ctx),
);
