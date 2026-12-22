import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { CLIENTS, LogoCloud, SAMPLES } from '@/components/marketing/logo-cloud';

const render = (props: Parameters<typeof LogoCloud>[0]) =>
  renderToStaticMarkup(createElement(LogoCloud, props));

test('invented companies are never presented as clients', () => {
  expect(render({ clients: [], showSamples: false })).toBe('');
  expect(render({ clients: [] })).toBe('');
  expect(render({ clients: [], showSamples: true })).toContain('not shown on the live site');
  const invented = SAMPLES.map((sample) => sample.src);
  expect(CLIENTS.filter((client) => invented.includes(client.src))).toEqual([]);
});

test('each client is announced once, and a short list still fills two equal loops', () => {
  const html = render({ clients: [{ name: 'Example Cafe', src: '/logos/clients/example.svg' }] });
  expect(html.match(/alt="Example Cafe"/g)).toHaveLength(1);
  expect(html.match(/<li/g)).toHaveLength(24);
  expect(html).toContain('25+ Businesses with 300+ active employees trust us');
});
