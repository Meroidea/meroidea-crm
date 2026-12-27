import { z } from 'zod';

/** The website's own pages: nothing else is counted, whatever a request claims. */
export const WEBSITE_PAGES = ['/', '/privacy', '/terms'] as const;

export const EVENT_KINDS = ['page_view', 'contact_seen', 'form_started'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

const tag = z.string().trim().max(100).optional().catch(undefined);

/**
 * How someone came to the website: the other site's name only, never its full address, and the
 * tags on our own links.
 */
export const arrivalSchema = z.object({
  referrerHost: z.string().trim().toLowerCase().max(253).optional().catch(undefined),
  utmSource: tag,
  utmMedium: tag,
  utmCampaign: tag,
  /** The link came from an ad: a Google or Microsoft ad click adds its own tag. */
  adClick: z.boolean().optional().catch(undefined),
});
export type Arrival = z.output<typeof arrivalSchema>;

export const websiteEventSchema = z.object({
  kind: z.enum(EVENT_KINDS),
  path: z.enum(WEBSITE_PAGES),
  visit: z.boolean(),
  arrival: arrivalSchema.nullable(),
});
export type WebsiteEventInput = z.output<typeof websiteEventSchema>;
