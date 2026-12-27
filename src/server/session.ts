import 'server-only';

import type { User } from '@supabase/supabase-js';
import { cache } from 'react';

import { twoStepNeed, type TwoStepNeed } from '@/lib/two-step';
import { isPlatformOwnerEmail } from '@/server/platform-owners';
import { createSupabaseServerClient } from '@/server/supabase/server';

export type SignedIn = { user: User; needs: TwoStepNeed };

/**
 * Who is signed in, checked with the auth server, and whether they still owe a second step
 * (ADR-144). Someone who does is signed in only enough to finish it: getTenantContext() and
 * getPlatformAdmin() both answer null until then, so no page, action or route opens early.
 */
export const getSignedIn = cache(async (): Promise<SignedIn | null> => {
  const supabase = await createSupabaseServerClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) return null;
  // The auth server verifies this exact token, so what it says about itself can then be believed.
  const {
    data: { user },
  } = await supabase.auth.getUser(token);
  if (!user) return null;
  return {
    user,
    needs: twoStepNeed({
      token,
      factors: user.factors ?? [],
      required: isPlatformOwnerEmail(user.email ?? ''),
    }),
  };
});
