import type { Arrival } from './schemas';

/** Where a visit came from, and what kind of device and program made it (ADR-149). */

export const CHANNELS = {
  search: 'Search engines',
  ai: 'AI assistants',
  social: 'Social media',
  paid: 'Ads',
  email: 'Email',
  referral: 'Other websites',
  direct: 'Typed in or unknown',
} as const;
export type Channel = keyof typeof CHANNELS;

export const channelLabel = (channel: string | null) =>
  channel && channel in CHANNELS ? CHANNELS[channel as Channel] : 'Not recorded';

/** Host endings, most specific first: gemini.google.com is not Google search. */
const KNOWN_SITES: [suffix: string, channel: Channel, name: string][] = [
  ['chatgpt.com', 'ai', 'ChatGPT'],
  ['chat.openai.com', 'ai', 'ChatGPT'],
  ['perplexity.ai', 'ai', 'Perplexity'],
  ['claude.ai', 'ai', 'Claude'],
  ['gemini.google.com', 'ai', 'Gemini'],
  ['copilot.microsoft.com', 'ai', 'Copilot'],
  ['mail.google.com', 'email', 'Gmail'],
  ['outlook.live.com', 'email', 'Outlook'],
  ['outlook.office.com', 'email', 'Outlook'],
  ['mail.yahoo.com', 'email', 'Yahoo Mail'],
  ['bing.com', 'search', 'Bing'],
  ['duckduckgo.com', 'search', 'DuckDuckGo'],
  ['ecosia.org', 'search', 'Ecosia'],
  ['search.yahoo.com', 'search', 'Yahoo'],
  ['search.brave.com', 'search', 'Brave'],
  ['facebook.com', 'social', 'Facebook'],
  ['instagram.com', 'social', 'Instagram'],
  ['linkedin.com', 'social', 'LinkedIn'],
  ['lnkd.in', 'social', 'LinkedIn'],
  ['tiktok.com', 'social', 'TikTok'],
  ['youtube.com', 'social', 'YouTube'],
  ['reddit.com', 'social', 'Reddit'],
  ['whatsapp.com', 'social', 'WhatsApp'],
  ['x.com', 'social', 'X'],
  ['twitter.com', 'social', 'X'],
  ['t.co', 'social', 'X'],
];

/** Google search answers on a domain per country: google.com, google.com.au, google.co.nz. */
const GOOGLE_SEARCH = /^(www\.)?google\.([a-z]{2,3}|com?\.[a-z]{2})$/;
/** Android apps give their package as the host. */
const APPS: Record<string, [Channel, string]> = {
  'com.google.android.googlequicksearchbox': ['search', 'Google'],
  'com.google.android.gm': ['email', 'Gmail'],
  'com.linkedin.android': ['social', 'LinkedIn'],
};

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const PAID = /^(cpc|ppc|cpm|paid.*|.*_paid|display|ads?)$/i;

function knownSite(host: string): [Channel, string] | null {
  if (APPS[host]) return APPS[host];
  if (GOOGLE_SEARCH.test(host)) return ['search', 'Google'];
  const site = KNOWN_SITES.find(([end]) => host === end || host.endsWith(`.${end}`));
  return site ? [site[1], site[2]] : null;
}

/**
 * A tag from a link is typed by whoever made the link: plain characters, one spelling. One that
 * holds an email address names a person, so it is dropped whole.
 */
function cleanTag(value: string | undefined): string | null {
  if (!value || value.includes('@')) return null;
  const cleaned = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ._+-]/gu, '')
    .trim()
    .slice(0, 60);
  return cleaned || null;
}

export type Attribution = {
  channel: Channel | null;
  source: string | null;
  campaign: string | null;
};

const UNKNOWN: Attribution = { channel: null, source: null, campaign: null };

/** `null` means the browser could not say: an open page from before, or a script turned off. */
export function classifyArrival(arrival: Arrival | null | undefined): Attribution {
  if (!arrival) return UNKNOWN;
  const host = arrival.referrerHost?.replace(/^www\./, '');
  const site = host ? knownSite(arrival.referrerHost ?? host) : null;
  const tagged = cleanTag(arrival.utmSource);
  // "facebook" or "google" on a link is the same place as the site itself.
  const taggedSite = tagged ? knownSite(tagged.includes('.') ? tagged : `${tagged}.com`) : null;
  const campaign = cleanTag(arrival.utmCampaign);
  const source = taggedSite?.[1] ?? tagged ?? site?.[1] ?? (host && HOST.test(host) ? host : null);

  const medium = arrival.utmMedium?.toLowerCase() ?? '';
  const channel: Channel =
    arrival.adClick || PAID.test(medium)
      ? 'paid'
      : /^e-?mail|newsletter/.test(medium)
        ? 'email'
        : (taggedSite?.[0] ?? (tagged ? 'referral' : null) ?? site?.[0] ?? null) ||
          (source ? 'referral' : 'direct');
  return { channel, source, campaign };
}

const BOT =
  /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|uptime|pingdom|facebookexternalhit|curl|wget|python|java\/|go-http|axios|node|okhttp|scrapy|phantom/i;

/** Programs that say what they are. One that pretends to be a person is counted as one. */
export function looksAutomated(userAgent: string | null): boolean {
  return !userAgent || !userAgent.startsWith('Mozilla/') || BOT.test(userAgent);
}

export function deviceOf(userAgent: string): 'phone' | 'tablet' | 'computer' {
  if (/iPad|Tablet|PlayBook|Silk/i.test(userAgent)) return 'tablet';
  if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? 'phone' : 'tablet';
  return /iPhone|iPod|Mobile/i.test(userAgent) ? 'phone' : 'computer';
}
