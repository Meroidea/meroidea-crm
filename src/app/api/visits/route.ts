import { websiteEventSchema } from '@/modules/website-analytics/schemas';
import { recordWebsiteEvent } from '@/modules/website-analytics/collect';
import { readJsonBody } from '@/server/request';

const MAX_BYTES = 2_000;

/**
 * Counts what happens on the public website (ADR-149). Always answers the same, so a sender never
 * learns whether it was counted.
 */
export async function POST(request: Request) {
  const answer = () => new Response(null, { status: 204 });
  // Browsers say where a request came from; another website cannot add to our figures.
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return answer();
  try {
    const input = websiteEventSchema.safeParse(await readJsonBody(request, MAX_BYTES));
    if (input.success) await recordWebsiteEvent(input.data, request.headers);
  } catch (error) {
    // Counting must never matter to the visitor. The name only: the request is not ours to log.
    console.error('[visits] failed', { name: error instanceof Error ? error.name : 'unknown' });
  }
  return answer();
}
