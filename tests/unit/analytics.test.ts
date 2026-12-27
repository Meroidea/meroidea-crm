import { describe, expect, it } from 'vitest';

import { buildSeries, describeChange, resolveRange } from '@/lib/analytics-range';
import { axisTicks } from '@/lib/chart-format';
import { classifyArrival, deviceOf, looksAutomated } from '@/modules/website-analytics/classify';
import { arrivalSchema, websiteEventSchema } from '@/modules/website-analytics/schemas';

describe('analytics periods (ADR-149)', () => {
  it('ends today and compares with as many days just before', () => {
    const range = resolveRange('7d', '2026-03-03');
    expect([range.from, range.to]).toEqual(['2026-02-25', '2026-03-03']);
    expect(range.previous).toEqual({ from: '2026-02-18', to: '2026-02-24' });
  });

  it('compares twelve months with the same months a year before, leap day included', () => {
    const range = resolveRange('12m', '2028-02-29');
    expect([range.from, range.to]).toEqual(['2027-03-01', '2028-02-29']);
    expect(range.previous).toEqual({ from: '2026-03-01', to: '2027-02-28' });
    const points = buildSeries(range, [{ day: '2028-02-10', value: 3 }], []);
    expect(points).toHaveLength(12);
    expect(points.at(-1)).toMatchObject({ key: '2028-02-01', value: 3, previous: 0 });
  });

  it('falls back to 30 days for a period it does not know', () => {
    expect(resolveRange('x', '2026-12-27').key).toBe('30d');
    expect(resolveRange(undefined, '2026-12-27').key).toBe('30d');
  });

  it('keeps empty days, lines the period before up by position, and ignores days outside', () => {
    const range = resolveRange('7d', '2026-12-27');
    const points = buildSeries(
      range,
      [
        { day: '2026-12-21', value: 2 },
        { day: '2026-12-28', value: 99 },
      ],
      [{ day: '2026-12-14', value: 5 }],
    );
    expect(points.map((point) => point.value)).toEqual([2, 0, 0, 0, 0, 0, 0]);
    expect(points[0]?.previous).toBe(5);
    expect(buildSeries(range, [], null)[0]?.previous).toBeNull();
  });

  it('describes a change in words, and never as a percentage of nothing', () => {
    const before = 'the 7 days before';
    expect(describeChange(12, 10, before)?.text).toBe('20% more than the 7 days before');
    expect(describeChange(5, 10, before)?.text).toBe('50% less than the 7 days before');
    expect(describeChange(4, 0, before)?.text).toBe('None in the 7 days before');
    expect(describeChange(0, 0, before)?.text).toBe('Same as the 7 days before');
    expect(describeChange(4, null, before)).toBeNull();
  });

  it('draws round axis steps that reach the highest value', () => {
    expect(axisTicks(7, true)).toEqual([0, 2, 4, 6, 8]);
    expect(axisTicks(3, true)).toEqual([0, 1, 2, 3]);
    expect(axisTicks(0, true)).toEqual([0, 1]);
    for (const max of [0.7, 9, 10, 101, 2_499, 81_234.56]) {
      const ticks = axisTicks(max, false);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeLessThanOrEqual(6);
    }
  });
});

describe('where a visit came from', () => {
  const from = (arrival: Record<string, unknown>) => {
    const { channel, source } = classifyArrival(arrivalSchema.parse(arrival));
    return [channel, source];
  };

  it('knows search, AI assistants, social media and other sites by their address', () => {
    expect(from({ referrerHost: 'www.google.com.au' })).toEqual(['search', 'Google']);
    expect(from({ referrerHost: 'gemini.google.com' })).toEqual(['ai', 'Gemini']);
    expect(from({ referrerHost: 'chatgpt.com' })).toEqual(['ai', 'ChatGPT']);
    expect(from({ referrerHost: 'l.facebook.com' })).toEqual(['social', 'Facebook']);
    expect(from({ referrerHost: 't.co' })).toEqual(['social', 'X']);
    expect(from({ referrerHost: 'www.localnews.example' })).toEqual([
      'referral',
      'localnews.example',
    ]);
    expect(from({})).toEqual(['direct', null]);
  });

  it('is not fooled by a look-alike address', () => {
    expect(from({ referrerHost: 'notfacebook.com' })).toEqual(['referral', 'notfacebook.com']);
    expect(from({ referrerHost: 'google.com.evil.example' })[0]).toBe('referral');
    expect(from({ referrerHost: '<script>' })).toEqual(['direct', null]);
  });

  it('puts the tags on a link before the site it was on', () => {
    expect(from({ referrerHost: 'google.com', utmSource: 'Google', utmMedium: 'cpc' })).toEqual([
      'paid',
      'Google',
    ]);
    expect(from({ referrerHost: 'google.com', adClick: true })).toEqual(['paid', 'Google']);
    expect(from({ utmSource: 'december news', utmMedium: 'email' })).toEqual([
      'email',
      'december news',
    ]);
    expect(from({ utmSource: 'facebook' })).toEqual(['social', 'Facebook']);
  });

  it('drops a tag that names a person', () => {
    expect(from({ utmSource: 'jo@example.com' })).toEqual(['direct', null]);
    expect(classifyArrival({ utmCampaign: 'jo@example.com' }).campaign).toBeNull();
  });

  it('says nothing when nothing is known', () => {
    expect(classifyArrival(null)).toEqual({ channel: null, source: null, campaign: null });
  });

  it('counts only the website’s own pages', () => {
    const event = { kind: 'page_view', visit: true, arrival: null };
    expect(websiteEventSchema.safeParse({ ...event, path: '/' }).success).toBe(true);
    expect(websiteEventSchema.safeParse({ ...event, path: '/dashboard' }).success).toBe(false);
  });
});

describe('what made the visit', () => {
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
  const chrome =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
  const android = (mobile: string) =>
    `Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 ${mobile}Safari/537.36`;

  it('tells phones, tablets and computers apart', () => {
    expect(deviceOf(iphone)).toBe('phone');
    expect(deviceOf(android('Mobile '))).toBe('phone');
    expect(deviceOf(android(''))).toBe('tablet');
    expect(deviceOf(chrome)).toBe('computer');
  });

  it('leaves out programs that say what they are, and nobody else', () => {
    for (const agent of [
      null,
      '',
      'curl/8.9.1',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/143.0.0.0 Safari/537.36',
    ]) {
      expect(looksAutomated(agent), String(agent)).toBe(true);
    }
    for (const agent of [iphone, chrome, android('Mobile ')]) {
      expect(looksAutomated(agent), agent).toBe(false);
    }
  });
});
