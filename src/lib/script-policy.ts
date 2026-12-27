/**
 * Which scripts a page may run (ADR-144). Every page made for its reader carries a fresh number
 * that only our own scripts are given; anything slipped into the page has no number and the
 * browser refuses to run it. Pages built once for everyone cannot carry one: they hold no one's
 * data, and may only run scripts from this site.
 */
const BUILT_ONCE = new Set([
  '/',
  '/awaiting-agreement',
  '/forgot-password',
  '/privacy',
  '/suspended',
  '/terms',
  '/verify',
]);

export const BASE_POLICY = "base-uri 'self'; form-action 'self'; object-src 'none'";
/** PDF pages are drawn by a worker from this site. */
const WORKERS = "worker-src 'self' blob:";

export const BUILT_ONCE_SCRIPTS = `script-src 'self' 'unsafe-inline'; ${WORKERS}`;

export function isBuiltOnce(pathname: string): boolean {
  return BUILT_ONCE.has(pathname.replace(/(.)\/+$/, '$1'));
}

export function scriptPolicy(nonce: string, development: boolean): string {
  return [
    // `strict-dynamic`: a script we trust may load its own parts, such as Meta's sign-in window.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    WORKERS,
  ].join('; ');
}
