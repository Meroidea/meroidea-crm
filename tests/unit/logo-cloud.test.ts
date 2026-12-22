import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';

import { CLIENTS_TITLE, LogoCloud } from '@/components/marketing/logo-cloud';

const render = (props: Parameters<typeof LogoCloud>[0]) =>
  renderToStaticMarkup(createElement(LogoCloud, props));

test('without clients the strip names kinds of business and claims no customers', () => {
  const html = render({ clients: [] });
  expect(html).toContain('Built for businesses like yours');
  expect(html).toContain('Grocery stores');
  expect(html).not.toContain(CLIENTS_TITLE);
  expect(html).not.toContain('<img');
});

test('each client is announced once, and a short list still fills two equal loops', () => {
  const html = render({ clients: [{ name: 'Example Cafe', src: '/logos/clients/example.svg' }] });
  expect(html.match(/alt="Example Cafe"/g)).toHaveLength(1);
  expect(html.match(/<li/g)).toHaveLength(24);
  expect(html).toContain(CLIENTS_TITLE);
  expect(html).not.toContain('Grocery stores');
});
