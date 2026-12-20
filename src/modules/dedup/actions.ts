'use server';

import { authedAction } from '@/server/action';

import { dismissDuplicateSchema } from './schemas';
import { dismissDuplicate } from './service';

export const dismissDuplicateAction = authedAction(
  {
    // The service checks contacts.merge or organizations.merge, by the kind of record.
    permission: null,
    input: dismissDuplicateSchema,
    revalidate: ['/contacts/duplicates', '/organizations/duplicates'],
  },
  (ctx, input) => dismissDuplicate(ctx, input),
);
