/**
 * A business's look on its own pages and emails (ADR-113): its logo and one brand colour. Shared
 * by the browser and the server, so a colour is checked the same way everywhere.
 */

export const BRAND_COLOR_PATTERN = /^#[0-9a-f]{6}$/;

/** The colour as `#rrggbb`, or null when it is not one. Accepts `#RGB` and any letter case. */
export function normalizeBrandColor(input: string | null | undefined): string | null {
  const value = (input ?? '').trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return BRAND_COLOR_PATTERN.test(value) ? value : null;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const LIGHT_TEXT = '#ffffff';
const DARK_TEXT = '#111827';

/**
 * The text colour that reads best on the brand colour: a pale yellow brand gets dark text on its
 * buttons, a navy one gets white. Whichever has the higher contrast wins.
 */
export function readableTextOn(hex: string): string {
  return contrastRatio(hex, LIGHT_TEXT) >= contrastRatio(hex, DARK_TEXT) ? LIGHT_TEXT : DARK_TEXT;
}

/**
 * The logo's version, taken from the random part of its stored name. Each upload gets a new name,
 * so links carrying it can be cached for a long time and still change when the logo does.
 */
export function logoVersion(logoPath: string | null | undefined): string | null {
  return /\/logo-([0-9a-f]{32})\.(?:png|jpg|webp)$/.exec(logoPath ?? '')?.[1]?.slice(0, 12) ?? null;
}

/** Where a business's logo is served: never a storage link, always our own route. */
export function logoHref(slug: string, version: string): string {
  return `/api/brand/${encodeURIComponent(slug)}/logo?v=${version}`;
}

/** The business's own sign-in page (ADR-113). A subdomain may serve it later. */
export function frontDoorPath(slug: string): string {
  return `/w/${encodeURIComponent(slug)}`;
}

export const LOGO_MAX_BYTES = 1024 * 1024;
export const LOGO_MAX_SIDE = 4096;

export type LogoType = 'png' | 'jpg' | 'webp';

export const LOGO_CONTENT_TYPES: Record<LogoType, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

/** A logo's kind from its leading bytes, never from its name or the type the browser claimed. */
export function detectLogoType(bytes: Uint8Array): LogoType | null {
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  if (
    bytes.length > 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)
  ) {
    return 'png';
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * The picture's width and height, read from its header, or null when the header can't be read.
 * A tiny file can still declare a picture big enough to exhaust a browser's memory, so logos
 * whose sides go past LOGO_MAX_SIDE are refused.
 */
export function logoDimensions(
  bytes: Uint8Array,
  type: LogoType,
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (type === 'png') {
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (type === 'webp') {
      const chunk = String.fromCharCode(...bytes.subarray(12, 16));
      if (chunk === 'VP8X') {
        const w = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
        const h = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
        return { width: w, height: h };
      }
      if (chunk === 'VP8L') {
        const bits = view.getUint32(21, true);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ') {
        return {
          width: view.getUint16(26, true) & 0x3fff,
          height: view.getUint16(28, true) & 0x3fff,
        };
      }
      return null;
    }
    // JPEG: walk the markers to the first start-of-frame.
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1]!;
      const length = view.getUint16(offset + 2);
      const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isFrame) return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      offset += 2 + length;
    }
    return null;
  } catch {
    return null;
  }
}

export type Onboarding = {
  /** When an admin hid the setup checklist from the dashboard. */
  checklistHiddenAt: string | null;
};

export function readOnboarding(value: unknown): Onboarding {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const hidden = record.checklistHiddenAt;
  return { checklistHiddenAt: typeof hidden === 'string' ? hidden : null };
}

/**
 * The brand colour becomes the theme's primary (buttons, links, focus rings, the sidebar's
 * current page) only when it is dark enough to read as link text on white (WCAG AA, 4.5:1).
 * A lighter colour still marks the logo tile and emails, with readable text on it.
 */
export function brandColorWorksAsTheme(color: string | null | undefined): boolean {
  const hex = normalizeBrandColor(color);
  return hex !== null && contrastRatio(hex, '#ffffff') >= 4.5;
}

/** The theme overrides for a brand colour, as CSS custom properties; null when none apply. */
export function brandThemeVariables(
  color: string | null | undefined,
): Record<string, string> | null {
  const hex = normalizeBrandColor(color);
  if (!hex || !brandColorWorksAsTheme(hex)) return null;
  const text = readableTextOn(hex);
  return {
    '--primary': hex,
    '--primary-foreground': text,
    '--ring': hex,
    '--sidebar-primary': hex,
    '--sidebar-primary-foreground': text,
  };
}

/** The same overrides as a `:root` rule, for a page-wide `<style>`. Values are checked hex only. */
export function brandThemeCss(color: string | null | undefined): string | null {
  const vars = brandThemeVariables(color);
  if (!vars) return null;
  return `:root{${Object.entries(vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(';')}}`;
}
