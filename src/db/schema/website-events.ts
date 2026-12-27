import { sql } from 'drizzle-orm';
import { bigint, boolean, char, check, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * What happens on the public website, counted without knowing who (ADR-149). No address, browser
 * string, cookie or visitor number is kept, not even scrambled, so no row can be tied to a person
 * or to another row. Platform data: written and read only through `src/modules/website-analytics`
 * on the server's privileged connection. RLS is on with no policies or grants.
 */
export const websiteEvents = pgTable(
  'website_events',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** page_view | contact_seen | form_started */
    kind: text().notNull(),
    path: text().notNull(),
    /** A page view that began a visit: someone arriving from outside the website. */
    isVisit: boolean().notNull().default(false),
    /** How the visit came: search, social, ai, paid, email, referral or direct. */
    channel: text(),
    /** The site's name or host, or the `utm_source` of the link. */
    source: text(),
    campaign: text(),
    /** phone | tablet | computer */
    device: text().notNull(),
    country: char({ length: 2 }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('website_events_created_idx').on(table.createdAt),
    check(
      'website_events_kind_check',
      sql`${table.kind} in ('page_view', 'contact_seen', 'form_started')`,
    ),
    check('website_events_device_check', sql`${table.device} in ('phone', 'tablet', 'computer')`),
    check('website_events_visit_check', sql`not ${table.isVisit} or ${table.kind} = 'page_view'`),
  ],
);
