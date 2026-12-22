// Creates a platform owner's login and prints a one-time link for them to choose their own
// password (ADR-121). Sign-up is switched off on the auth server, so this, run by whoever holds
// the secret key, is how the first owner (and any later one) gets in.
//
//   npm run platform:owner -- owner@example.com
//
// The address must already be in PLATFORM_ADMIN_EMAILS. Nobody sets or sees the password: the
// login is made with a random one nobody keeps, and the link signs its owner in once, at
// /auth/confirm, then asks them to choose their own (the same path as every staff invite). Run
// again for the same address to get a fresh link; the login is never made twice.
//
// It reads .env.local like the app does. For production, run it with production's values:
// NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, APP_URL and PLATFORM_ADMIN_EMAILS.

import { randomBytes } from 'node:crypto';

import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';

nextEnv.loadEnvConfig(process.cwd());

function fail(message) {
  console.error(`Platform owner: ${message}`);
  process.exit(1);
}

const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  fail('give the owner’s email address, e.g. npm run platform:owner -- owner@example.com');
}

const owners = (process.env.PLATFORM_ADMIN_EMAILS ?? '')
  .split(',')
  .map((entry) => entry.trim().toLowerCase())
  .filter(Boolean);
if (!owners.includes(email)) {
  fail(`${email} is not in PLATFORM_ADMIN_EMAILS. Add it there first, then run this again.`);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
const appUrl = process.env.APP_URL;
if (!url || !secretKey || !appUrl) {
  fail('set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY and APP_URL first.');
}

const supabase = createClient(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const created = await supabase.auth.admin.createUser({
  email,
  // Never used: the owner chooses their own through the link.
  password: randomBytes(24).toString('base64url'),
  email_confirm: true,
  user_metadata: { full_name: 'Platform owner' },
});
if (created.error && created.error.code !== 'email_exists') {
  fail(`the login could not be made (${created.error.code ?? created.error.message}).`);
}

const { data, error } = await supabase.auth.admin.generateLink({ type: 'recovery', email });
const tokenHash = data?.properties?.hashed_token;
if (error || !tokenHash) {
  fail(`the password link could not be made (${error?.code ?? 'no token'}).`);
}

const link = new URL('/auth/confirm', appUrl);
link.searchParams.set('token_hash', tokenHash);
link.searchParams.set('type', 'recovery');

console.log(
  created.error
    ? `${email} already has a login. A new one-time link to choose its password:`
    : `Made a login for ${email}. Open this one-time link to choose its password:`,
);
console.log(`\n  ${link}\n`);
console.log(
  'It works once and expires soon. It signs whoever opens it in as this owner: send it to no one.',
);
