import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { LOGO_FACES, LOGO_LETTERS } from '@/components/brand/meroidea-logo-art';

const env = { APP_URL: 'https://crm.example.com' };
vi.mock('@/server/env', () => ({ serverEnv: () => env }));
const { renderEmail } = await import('@/server/email-template');

const file = (name: string) => readFileSync(path.join(process.cwd(), name), 'utf8');

describe('the Meroidea logo', () => {
  it('is the same drawing in the app, the browser icon and the logo file', () => {
    const icon = file('src/app/icon.svg');
    const logo = file('public/brand/meroidea-logo.svg');
    for (const { d, stops } of LOGO_FACES) {
      expect(icon).toContain(`d="${d}"`);
      expect(logo).toContain(`d="${d}"`);
      for (const color of stops) expect(icon).toContain(color);
    }
    for (const d of LOGO_LETTERS) expect(logo).toContain(`d="${d}"`);
  });
});

describe('the logo in emails', () => {
  const render = (sender: Parameters<typeof renderEmail>[0]['sender']) =>
    renderEmail({ sender, preheader: 'Hello', blocks: [], reason: 'Because.' }).html;

  it('heads platform emails, with the name in text beside it', () => {
    const html = render({ kind: 'platform' });
    expect(html).toContain('src="https://crm.example.com/brand/email-mark.png"');
    expect(html).toContain('>Meroidea</td>');
  });

  it('never appears on a business’s own emails', () => {
    expect(render({ kind: 'business', name: 'Harbour Cafe' })).not.toContain('email-mark');
  });

  it('falls back to the initial when the app has no https address', () => {
    env.APP_URL = 'http://localhost:3000';
    const html = render({ kind: 'platform' });
    env.APP_URL = 'https://crm.example.com';
    expect(html).not.toContain('<img');
    expect(html).toContain('>M</td>');
  });
});
