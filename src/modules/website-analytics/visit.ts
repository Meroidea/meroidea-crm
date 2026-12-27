import type { Arrival, EventKind, WebsiteEventInput } from './schemas';

/**
 * The browser's side of counting visits (ADR-149). What it knows lives in this module's memory
 * and is gone when the tab moves on: nothing is stored on the visitor's device.
 */

type Visit = {
  arrival: Arrival | null;
  /** This page load began a visit: from outside, and not a reload or the Back button. */
  counted: boolean;
};

let visit: Visit | null = null;
let lastPath: string | null = null;
const sent = new Set<EventKind>();

function currentVisit(): Visit {
  if (visit) return visit;
  const query = new URLSearchParams(window.location.search);
  const read = (name: string) => query.get(name)?.slice(0, 100) || undefined;
  let referrerHost: string | undefined;
  try {
    referrerHost = document.referrer ? new URL(document.referrer).hostname : undefined;
  } catch {
    referrerHost = undefined;
  }
  const inside = referrerHost === window.location.hostname;
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  visit = {
    arrival: inside
      ? null
      : {
          referrerHost,
          utmSource: read('utm_source'),
          utmMedium: read('utm_medium'),
          utmCampaign: read('utm_campaign'),
          adClick: query.has('gclid') || query.has('msclkid') || undefined,
        },
    counted: !inside && (navigation?.type ?? 'navigate') === 'navigate',
  };
  return visit;
}

function send(event: WebsiteEventInput) {
  const body = new Blob([JSON.stringify(event)], { type: 'application/json' });
  navigator.sendBeacon?.('/api/visits', body);
}

export function countPage(path: string) {
  // React runs effects twice in development, and a link to a section keeps the same page.
  if (path === lastPath) return;
  const first = lastPath === null;
  lastPath = path;
  const { arrival, counted } = currentVisit();
  send({
    kind: 'page_view',
    path: path as WebsiteEventInput['path'],
    visit: first && counted,
    arrival,
  });
}

/** A step towards an enquiry, once per visit; page loads that began no visit are left out. */
export function countStep(kind: 'contact_seen' | 'form_started') {
  const { arrival, counted } = currentVisit();
  if (!counted || sent.has(kind)) return;
  sent.add(kind);
  send({ kind, path: '/', visit: false, arrival });
}

/** How this visitor came, to go with the enquiry they send. */
export const enquiryArrival = (): Arrival | null => currentVisit().arrival;
