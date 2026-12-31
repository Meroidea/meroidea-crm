/**
 * How the sign-in cookies are written, by the server and by the browser alike: over https only,
 * except on a developer's own machine. Pass it to every Supabase client that uses cookies, or the
 * next one to renew the session would write the cookie without it.
 */
export const authCookieOptions = { secure: process.env.NODE_ENV === 'production' };
