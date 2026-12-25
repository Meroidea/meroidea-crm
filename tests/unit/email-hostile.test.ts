import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';

import { htmlToText } from '@/modules/social/email-parse';

// Anyone can email a business, so reading a message must stay quick whatever is in it (ADR-143).
const SIZE = 400_000;
const took = (run: () => unknown) => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

describe('hostile email markup', () => {
  it.each([
    ['unclosed tags', '<'],
    ['unclosed scripts', '<script>'],
    ['half-open scripts', '<script '],
    ['tabs', '\t'],
    ['spaces and line ends', ' \n'],
    ['deep nesting', '<div>'],
    ['ampersands', '&#'],
    ['closing tags', '</script'],
  ])('%s are read in time that grows with their length only', (_name, unit) => {
    expect(took(() => htmlToText(unit.repeat(SIZE / unit.length) + 'x'))).toBeLessThan(1000);
  });

  it('keeps the library’s own slow reader out of the way', async () => {
    const source = `From: a@example.com\r\nTo: b@example.com\r\nContent-Type: text/html\r\n\r\n${'<div>'.repeat(20_000)}Hello`;
    const start = performance.now();
    const parsed = await simpleParser(source, {
      skipImageLinks: true,
      skipTextLinks: true,
      skipHtmlToText: true,
      skipTextToHtml: true,
    });
    expect(performance.now() - start).toBeLessThan(1000);
    expect(htmlToText(parsed.html || '')).toBe('Hello');
  });
});

describe('words from an HTML email', () => {
  it('reads the same words as before', () => {
    expect(
      htmlToText(
        '<html><head><title>T</title><style>p{}</style></head><body><p>Hi <b>there</b></p><ul><li>One</li><li>Two</li></ul>a<br/>b&nbsp;&amp;&nbsp;c&#39;s<script>alert(1)</script ></body></html>',
      ),
    ).toBe("Hi there\n\u2022 One\n\u2022 Two\na\nb & c's");
    expect(htmlToText('5 < 6 and nothing after')).toBe('5 < 6 and nothing after');
    expect(htmlToText('<header>Kept</header><!-- not --><p>End</p>')).toBe(
      'Kept\nEnd'.replace('\n', ''),
    );
  });
});
