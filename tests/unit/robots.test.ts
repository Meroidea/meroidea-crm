import { describe, expect, it } from 'vitest';

import robots from '@/app/robots';

/** As crawlers read it: the longest matching rule decides, and "allow" wins a tie. */
function mayFetch(path: string): boolean {
  const rules = [robots().rules].flat()[0]!;
  const longest = (list: string | string[] | undefined) =>
    Math.max(
      -1,
      ...[list ?? []].flat().flatMap((rule) => (path.startsWith(rule) ? rule.length : [])),
    );
  return longest(rules.allow) >= longest(rules.disallow);
}

describe('robots.txt', () => {
  it('lets a calendar app read a calendar address (ADR-117)', () => {
    expect(mayFetch('/api/calendar/abc.ics')).toBe(true);
  });

  it('keeps the rest of the API, the console and one-time links closed', () => {
    for (const path of ['/api/visits', '/api/cron/x', '/platform', '/agreement/x', '/offer/x']) {
      expect(mayFetch(path), path).toBe(false);
    }
    expect(mayFetch('/')).toBe(true);
  });
});
