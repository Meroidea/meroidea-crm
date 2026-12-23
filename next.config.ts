import type { NextConfig } from 'next';

// Directives that hold without nonces, so they cannot break the editor, video embeds or Next's own
// scripts. A full script policy is a separate step (ADR-059).
const baseDirectives = "base-uri 'self'; form-action 'self'; object-src 'none'";

// Pages whose address carries a one-time secret: never sent onward in a Referer header.
const secretLinkPages = '/:area(offer|agreement|r|support|jobs|f|sign|upload|portal)/:path*';

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // The AI assistant takes a document of up to 4 MB for review (ADR-074); the default is 1 MB.
      // Vercel caps a request at 4.5 MB whatever this says.
      bodySizeLimit: '5mb',
    },
  },
  // Pages that moved into Settings, or out of it (ADR-119): old bookmarks, emails and links keep
  // working, query strings included. Temporary, so a later move is never stuck in a browser cache.
  async redirects() {
    const moved: [source: string, destination: string][] = [
      ['/profile', '/settings/profile'],
      ['/email/signature', '/settings/signature'],
      ['/social/accounts', '/settings/channels'],
      ['/social/templates', '/settings/whatsapp-templates'],
      ['/helpdesk/settings', '/settings/helpdesk'],
      ['/books/settings', '/settings/books'],
      ['/audit', '/settings/audit-log'],
      ['/settings/automations', '/automations'],
      // Reports moved to Insight → Reports, the report library (ADR-120).
      ['/books/reports', '/reports'],
      ['/books/reports/profit-and-loss', '/reports/profit-and-loss'],
      ['/books/reports/balance-sheet', '/reports/balance-sheet'],
      ['/books/reports/cash-flow', '/reports/cash-flow'],
      ['/books/reports/trial-balance', '/reports/trial-balance'],
      ['/books/reports/general-ledger', '/reports/general-ledger'],
      ['/books/reports/aged-receivables', '/reports/aged-receivables'],
      ['/books/reports/aged-payables', '/reports/aged-payables'],
      ['/books/reports/payroll', '/reports/payroll-summary'],
      ['/books/reports/gst', '/reports/gst-detail'],
      ['/books/reports/tpar', '/books/tpar'],
      ['/books/reports/fbt', '/books/fbt'],
      // Hiring became part of Staff (ADR-136).
      ['/hiring', '/staff'],
      ['/hiring/new', '/staff/new'],
      ['/hiring/:id', '/staff/:id?section=documents'],
      ['/inventory/valuation', '/reports/stock-valuation'],
    ];
    return moved.map(([source, destination]) => ({ source, destination, permanent: false }));
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Location is for clocking in at the workplace (ADR-033); nothing uses the rest.
          {
            key: 'Permissions-Policy',
            value:
              'camera=(), microphone=(), geolocation=(self), payment=(), usb=(), browsing-topics=()',
          },
        ],
      },
      // No other site may frame the app (clickjacking), except website forms, which a business
      // embeds on its own site (/f/{key}?embed=1), and live chat widgets (/chat/{key}), whose
      // policy proxy.ts sets from the sites each business listed (ADR-072).
      {
        source: '/:path((?!f/|chat/).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: `frame-ancestors 'none'; ${baseDirectives}` },
        ],
      },
      {
        source: '/f/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: `frame-ancestors *; ${baseDirectives}` },
        ],
      },
      { source: secretLinkPages, headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
      {
        source: '/api/esign/sign/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      { source: '/auth/confirm', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ];
  },
  logging: {
    // The dev server otherwise prints every Server Action's arguments to the terminal, which
    // includes passwords, tax file numbers and bank details.
    serverFunctions: false,
    // The address of a one-time offer link is its secret; keep it out of the request log too.
    incomingRequests: {
      ignore: [
        /^\/offer\//,
        /^\/agreement\//,
        // A set-your-password link: its query string is a one-time sign-in token.
        /^\/auth\/confirm/,
        /^\/jobs\//,
        /^\/api\/jobs\//,
        /^\/r\//,
        /^\/api\/reviews\//,
        /^\/support\//,
        /^\/api\/support\//,
        // A website form's key is what lets anyone post to it.
        /^\/f\//,
        /^\/api\/forms\//,
        // A signing link is the signer's credential (ADR-094).
        /^\/sign\//,
        /^\/api\/esign\/sign\//,
        // A customer's upload link is their credential (ADR-106).
        /^\/upload\//,
        // So is their client portal link (ADR-116).
        /^\/portal\//,
        // A calendar feed's address is its owner's credential (ADR-117).
        /^\/api\/calendar\//,
        // A help article link sent to a customer carries a read token in `r` until the page
        // drops it (ADR-071). Matched on the query, so ordinary help pages are still logged.
        /^\/help\/[^?]*\?(?:[^#]*&)?r=/,
      ],
    },
  },
};

export default nextConfig;
