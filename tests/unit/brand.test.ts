import { describe, expect, it, vi } from 'vitest';

import {
  brandColorWorksAsTheme,
  brandThemeCss,
  contrastRatio,
  detectLogoType,
  frontDoorPath,
  logoDimensions,
  logoHref,
  logoVersion,
  normalizeBrandColor,
  readableTextOn,
  readOnboarding,
} from '@/lib/tenant/brand';

vi.mock('@/server/env', () => ({ serverEnv: () => ({ APP_URL: 'https://crm.example.com' }) }));

const { renderEmail } = await import('@/server/email-template');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function jpeg(width: number, height: number): Uint8Array {
  // SOI, an APP0 segment, then a baseline start-of-frame with the size.
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 255,
    height & 255,
    (width >> 8) & 255,
    width & 255,
    0x03,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
}

function webpVp8x(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from('RIFF'), 0);
  bytes.set(Buffer.from('WEBP'), 8);
  bytes.set(Buffer.from('VP8X'), 12);
  const w = width - 1;
  const h = height - 1;
  bytes.set(
    [w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255],
    24,
  );
  return bytes;
}

describe('brand colour', () => {
  it('accepts #rgb and #rrggbb in any case, and nothing else', () => {
    expect(normalizeBrandColor('#ABC')).toBe('#aabbcc');
    expect(normalizeBrandColor(' #1D4ED8 ')).toBe('#1d4ed8');
    expect(normalizeBrandColor('blue')).toBeNull();
    expect(normalizeBrandColor('#1d4ed8;}body{')).toBeNull();
    expect(normalizeBrandColor(null)).toBeNull();
  });

  it('picks the text colour that reads best on it', () => {
    expect(readableTextOn('#1d4ed8')).toBe('#ffffff');
    expect(readableTextOn('#fde047')).toBe('#111827');
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });

  it('becomes the theme only when it reads as link text on white', () => {
    expect(brandColorWorksAsTheme('#1d4ed8')).toBe(true);
    expect(brandColorWorksAsTheme('#fde047')).toBe(false);
    expect(brandThemeCss('#fde047')).toBeNull();
    expect(brandThemeCss('#1d4ed8')).toBe(
      ':root{--primary:#1d4ed8;--primary-foreground:#ffffff;--ring:#1d4ed8;--sidebar-primary:#1d4ed8;--sidebar-primary-foreground:#ffffff}',
    );
    expect(brandThemeCss('</style><script>')).toBeNull();
  });
});

describe('logo files', () => {
  it('knows a logo by its leading bytes, never by its name', () => {
    expect(detectLogoType(PNG)).toBe('png');
    expect(detectLogoType(jpeg(10, 10))).toBe('jpg');
    expect(detectLogoType(webpVp8x(10, 10))).toBe('webp');
    expect(detectLogoType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectLogoType(Buffer.from('GIF89a......'))).toBeNull();
  });

  it('reads each kind’s declared size', () => {
    expect(logoDimensions(PNG, 'png')).toEqual({ width: 1, height: 1 });
    expect(logoDimensions(jpeg(640, 480), 'jpg')).toEqual({ width: 640, height: 480 });
    expect(logoDimensions(webpVp8x(5000, 300), 'webp')).toEqual({ width: 5000, height: 300 });
    expect(logoDimensions(new Uint8Array([0xff, 0xd8, 0xff]), 'jpg')).toBeNull();
  });

  it('takes its version from the stored name, and is served only by our route', () => {
    const path = `00000000-0000-0000-0000-000000000000/logo-${'ab'.repeat(16)}.png`;
    expect(logoVersion(path)).toBe('abababababab');
    expect(logoVersion('elsewhere/picture.png')).toBeNull();
    expect(logoHref('harbour-cafe', 'abababababab')).toBe(
      '/api/brand/harbour-cafe/logo?v=abababababab',
    );
    expect(frontDoorPath('harbour-cafe')).toBe('/w/harbour-cafe');
  });

  it('reads the checklist state, ignoring anything else', () => {
    expect(readOnboarding({ checklistHiddenAt: '2026-12-18T00:00:00Z' }).checklistHiddenAt).toBe(
      '2026-12-18T00:00:00Z',
    );
    expect(readOnboarding({ checklistHiddenAt: 5 }).checklistHiddenAt).toBeNull();
    expect(readOnboarding(null).checklistHiddenAt).toBeNull();
  });
});

describe('business emails', () => {
  const base = {
    preheader: 'p',
    heading: 'Welcome',
    blocks: [{ type: 'paragraph' as const, text: 'Hi' }],
    reason: 'r',
  };

  it('show the business’s logo from our own route', () => {
    const { html } = renderEmail({
      ...base,
      sender: {
        kind: 'business',
        name: 'Harbour Cafe',
        logoUrl: 'https://crm.example.com/api/brand/harbour-cafe/logo?v=abababababab',
      },
    });
    expect(html).toContain(
      'src="https://crm.example.com/api/brand/harbour-cafe/logo?v=abababababab"',
    );
  });

  it('never show a picture from anywhere else, falling back to the initial', () => {
    for (const logoUrl of [
      'https://evil.example.net/api/brand/harbour-cafe/logo',
      'http://crm.example.com/api/brand/harbour-cafe/logo',
      'https://crm.example.com/somewhere/else.png',
      'javascript:alert(1)',
    ]) {
      const { html } = renderEmail({
        ...base,
        sender: { kind: 'business', name: 'Harbour Cafe', logoUrl },
      });
      expect(html).not.toContain('<img');
      expect(html).toContain('>H</td>');
    }
  });

  it('keep the initial readable on a light brand colour', () => {
    const { html } = renderEmail({
      ...base,
      sender: { kind: 'business', name: 'Sunny Grocer', color: '#fde047' },
    });
    expect(html).toContain('color:#111827');
  });
});
