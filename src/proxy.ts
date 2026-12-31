import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { authCookieOptions } from '@/lib/auth-cookies';
import { publicEnv } from '@/lib/env.public';
import { BASE_POLICY, isBuiltOnce, scriptPolicy } from '@/lib/script-policy';
import { chatFramePolicy } from '@/modules/social/livechat-frame';

/**
 * Refreshes the Supabase session cookie on every navigation, and says which scripts the page may
 * run (ADR-144). Authorization itself happens in pages and actions via getTenantContext():
 * proxy checks are optimistic only (Next.js docs).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const policy = await contentPolicy(pathname);
  // Next.js reads the number from the request's own policy and puts it on its scripts.
  if (policy) request.headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request });

  const supabase = createServerClient(publicEnv.supabaseUrl, publicEnv.supabasePublishableKey, {
    cookieOptions: authCookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  await supabase.auth.getUser();

  if (policy) response.headers.set('Content-Security-Policy', policy);
  return response;
}

/** Null where next.config.ts already says enough: pages built once, and routes with no page. */
async function contentPolicy(pathname: string): Promise<string | null> {
  if (pathname.startsWith('/api/') || isBuiltOnce(pathname)) return null;
  const scripts = scriptPolicy(
    Buffer.from(crypto.randomUUID()).toString('base64'),
    process.env.NODE_ENV === 'development',
  );
  // A live chat widget's page may be framed only by the sites its business listed (ADR-072).
  const chat = /^\/chat\/([^/]+)\/?$/.exec(pathname);
  if (chat?.[1]) return `${await chatFramePolicy(chat[1])}; ${scripts}`;
  // Website forms are embedded on the business's own site.
  const ancestors = pathname.startsWith('/f/') ? '*' : "'none'";
  return `frame-ancestors ${ancestors}; ${BASE_POLICY}; ${scripts}`;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|logos/|widget/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
