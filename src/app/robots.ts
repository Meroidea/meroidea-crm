import type { MetadataRoute } from 'next';

/**
 * The public site may be indexed; the platform console, API and one-time links may not. Signed-in
 * pages already need a session, so they never show search engines anything either way.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      // Google Calendar obeys this file when someone subscribes to their calendar address, so the
      // feeds stay open (ADR-117). Nothing links to one, and each is sent with noindex.
      allow: ['/', '/api/calendar/'],
      disallow: [
        '/platform',
        '/api/',
        '/auth/',
        '/agreement/',
        '/offer/',
        '/set-password',
        '/chat/',
      ],
    },
  };
}
