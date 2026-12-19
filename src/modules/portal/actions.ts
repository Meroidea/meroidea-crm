'use server';

import { authedAction } from '@/server/action';

import { createPortalLinkSchema, portalLinkIdSchema } from './schemas';
import * as portalService from './service';

const PATHS = ['/contacts', '/opportunities'];

export const createPortalLinkAction = authedAction(
  { permission: 'portal.share', input: createPortalLinkSchema, revalidate: PATHS },
  (ctx, input) => portalService.createPortalLink(ctx, input),
);
export const revokePortalLinkAction = authedAction(
  { permission: 'portal.share', input: portalLinkIdSchema, revalidate: PATHS },
  (ctx, input) => portalService.revokePortalLink(ctx, input.id),
);
