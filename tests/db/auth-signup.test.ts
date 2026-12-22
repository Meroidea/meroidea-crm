import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { publicEnv } from '@/lib/env.public';
import { readSignupExposure } from '@/modules/platform/auth-settings';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

// ADR-123: the auth server's own sign-up endpoint answers anyone holding the public key, which
// every browser has. Closing sign-up only in the app left it open; these run against the local
// auth server, so they fail if supabase/config.toml opens it again.

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const options = { auth: { autoRefreshToken: false, persistSession: false } };

let stranger: SupabaseClient;
const madeHere: string[] = [];

beforeAll(() => {
  stranger = createClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, options);
});

afterAll(async () => {
  const admin = createSupabaseAdminClient();
  for (const id of madeHere) await admin.auth.admin.deleteUser(id);
});

describe('sign-up on the auth server', () => {
  it('a stranger with the public key cannot make a login', async () => {
    const { data, error } = await stranger.auth.signUp({
      email: mail('stranger'),
      password: 'stranger-staple-42',
    });
    if (data.user) madeHere.push(data.user.id);
    expect(error?.code).toBe('signup_disabled');
    expect(data.user).toBeNull();
    expect(data.session).toBeNull();
  });

  it('a stranger cannot make a login through a one-time sign-in code either', async () => {
    const { error } = await stranger.auth.signInWithOtp({ email: mail('code') });
    expect(error?.code).toBe('signup_disabled');
  });

  it('the server still makes logins, and their owner still signs in', async () => {
    const admin = createSupabaseAdminClient();
    const email = mail('invited');
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: 'correct-horse-staple-42',
      email_confirm: true,
    });
    expect(error).toBeNull();
    if (data.user) madeHere.push(data.user.id);

    const signedIn = await stranger.auth.signInWithPassword({
      email,
      password: 'correct-horse-staple-42',
    });
    expect(signedIn.error).toBeNull();
    expect(signedIn.data.session).not.toBeNull();
    await stranger.auth.signOut({ scope: 'local' });
  });

  it('the server still issues one-time password links', async () => {
    const admin = createSupabaseAdminClient();
    const email = mail('linked');
    const { data } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (data.user) madeHere.push(data.user.id);
    const link = await admin.auth.admin.generateLink({ type: 'recovery', email });
    expect(link.error).toBeNull();
    expect(link.data.properties?.hashed_token).toBeTruthy();
  });

  it('the platform console reads sign-up as closed', async () => {
    await expect(readSignupExposure()).resolves.toBe('closed');
  });
});
