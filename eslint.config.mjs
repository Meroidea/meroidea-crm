import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Tenant isolation: the raw and admin clients connect as `postgres` and bypass RLS.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/server/db/client',
                '@/server/db/admin',
                '**/server/db/client',
                '**/server/db/admin',
              ],
              message:
                'Raw/admin DB clients bypass RLS. Use withRls(ctx, …) — see docs/architecture.md. adminDb is only for migrations, seeds, cron and verified webhooks.',
            },
          ],
        },
      ],
    },
  },
  {
    // provision.ts writes the first tenant, before any membership exists for RLS to match.
    // settings/workspace.ts updates the caller's own `tenants` row, which users may only read.
    files: [
      'src/server/db/**/*.ts',
      'src/db/seed.ts',
      'src/modules/tenants/provision.ts',
      'src/modules/settings/workspace.ts',
      // The new hire's one-time link: no session exists, the link's secret is the credential.
      'src/modules/hiring/public.ts',
      // A signer's link for a signature request: no session; the link's hash (plus an emailed code
      // when asked for) is the credential, and only that signer and request are touched (ADR-094).
      'src/modules/esign/public.ts',
      // A customer's upload link for requested documents: no session; the link's hash is the
      // credential, and it only takes files for that request's own checklist items (ADR-106).
      'src/modules/documents/public.ts',
      // The client portal: no session; the link's hash is the credential and reaches only the one
      // person (and opportunity) it names (ADR-116).
      'src/modules/portal/public.ts',
      // Their login, created right after that link's acceptance is committed (ADR-048).
      'src/modules/access/hire-login.ts',
      // A job's public apply page: no session, the job's unguessable address is the credential.
      'src/modules/recruitment/public.ts',
      // Public review and support pages: no session, the page's unguessable address is the credential.
      'src/modules/reviews/public.ts',
      'src/modules/helpdesk/public.ts',
      // A business's website lead form: no session, the form's unguessable key is the credential.
      'src/modules/leads/public.ts',
      // Scheduled lead alerts across businesses; in the app, only for the caller's own business.
      'src/modules/notifications/alerts.ts',
      // Scheduled expiry reminders to staff who have no login (ADR-133).
      'src/modules/staff-files/reminders.ts',
      // The platform owner's console works across every business by design (ADR-029).
      'src/modules/platform/service.ts',
      // The admin's service-agreement link: they cannot sign in until they accept (ADR-047).
      'src/modules/platform/agreement-public.ts',
      // Saves coming back from the document editing server: a verified webhook, no session.
      'src/modules/files/editor-save.ts',
      // Re-sealing payroll details onto a new key, across businesses, for platform owners (ADR-040).
      'src/modules/hiring/key-rotation.ts',
      // Our copy of Fair Work's published rates: public data with no tenant, closed to every signed-in
      // role so nobody can put a wrong rate in it (ADR-140).
      'src/server/award-store.ts',
      // The daily award rates run across businesses, called only by the scheduler's route (ADR-140).
      'src/modules/hiring/award-daily.ts',
      // Per-sender counters for the public forms; no tenant data, no session (ADR-039).
      'src/server/rate-limit.ts',
      // The website's "Let's talk" form: no session; it only ever inserts a new enquiry.
      'src/modules/enquiries/public.ts',
      // Website enquiries are platform data, read only by platform owners (ADR-029).
      'src/modules/enquiries/service.ts',
      // Counts visits to the public website: no session; it only ever inserts, and nothing that
      // identifies the visitor (ADR-149).
      'src/modules/website-analytics/collect.ts',
      // Website figures are platform data, read only by platform owners (ADR-149).
      'src/modules/website-analytics/queries.ts',
      // How much each business uses Meroidea, for platform owners: counts only, never a person or
      // a record (ADR-149).
      'src/modules/platform/usage.ts',
      // Social inbox webhooks: Meta's verified by signature, TikTok's only trigger a read through
      // TikTok's API with the account's own token; no session (ADR-064).
      'src/modules/social/webhooks.ts',
      // The daily Bin sweep, run only by the scheduler's route (ADR-093).
      'src/modules/social/bin-sweep.ts',
      // The daily removal of checklist uploads never finished, run only by the scheduler's
      // route; it reads storage's own table and touches only unreferenced objects (ADR-106).
      'src/modules/documents/upload-sweep.ts',
      // The daily document Bin sweep, run only by the scheduler's route (ADR-110).
      'src/modules/files/bin-sweep.ts',
      // Re-sealing account tokens onto a new key with the payroll numbers (ADR-040, ADR-064).
      'src/modules/social/key-rotation.ts',
      // The public help portal: no session; starts from the business's slug, reads published
      // articles and writes only read counts, feedback and a linked customer's read (ADR-071).
      'src/modules/kb/public.ts',
      'src/modules/social/livechat-public.ts',
      'src/modules/social/livechat-widget.ts',
      // A business's own sign-in page and logo: no session; starts from the slug, serves only an
      // open business's name, colour and logo, and checks membership before branding an email
      // (ADR-113).
      'src/modules/settings/public.ts',
      // A person's calendar feed: no session; starts from the link's hash, then reads as that
      // person through the ordinary queries and RLS (ADR-117).
      'src/modules/calendar/public.ts',
      // Webhooks (ADR-117): the inbound route starts from the key's hash and acts as the key's
      // person through module services; the sender claims queued deliveries the database wrote
      // and builds each body as the endpoint's person.
      'src/modules/webhooks/inbound.ts',
      'src/modules/webhooks/outbound.ts',
      // A business's own mailbox (ADR-117): claims a mailbox to read, stores what arrived as the
      // email webhook does, and keeps the read position. Sends still run as the signed-in person.
      'src/modules/social/mailbox-sync.ts',
      // Automations: claims events, reads rules and writes the run log across one business (or
      // every business for the scheduler). Each step runs through a module's service under RLS
      // as the person the rule runs as, never through this client (ADR-114).
      'src/modules/automations/runner.ts',
    ],
    rules: { 'no-restricted-imports': 'off' },
  },
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'drizzle/**',
    'playwright-report/**',
    'test-results/**',
    // The built document editor site and its download (ADR-108): upstream code, not ours.
    'editor-host/.vercel/**',
    'editor-host/.work/**',
  ]),
]);

export default eslintConfig;
