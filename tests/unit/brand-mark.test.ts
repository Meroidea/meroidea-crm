import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BrandMark } from '@/components/brand/brand-mark';
import { LOGO_FACES } from '@/components/brand/meroidea-logo-art';

const RIBBONS = LOGO_FACES[0]!.d;
const render = (props: Partial<Parameters<typeof BrandMark>[0]>) =>
  renderToStaticMarkup(
    createElement(BrandMark, {
      name: 'Harbour Cafe',
      slug: 'harbour-cafe',
      logoVersion: null,
      color: null,
      ...props,
    }),
  );

describe('a business’s mark (ADR-122)', () => {
  it('is Meroidea’s logo until the business sets its own', () => {
    expect(render({})).toContain(RIBBONS);
  });

  it('is the business’s logo once uploaded', () => {
    const html = render({ logoVersion: 'abababababab' });
    expect(html).toContain('/api/brand/harbour-cafe/logo?v=abababababab');
    expect(html).not.toContain(RIBBONS);
  });

  it('is its initial on its own colour when it has only chosen a colour', () => {
    const html = render({ color: '#0f766e' });
    expect(html).toContain('>H</span>');
    expect(html).not.toContain(RIBBONS);
  });

  it('never puts Meroidea’s logo in front of the business’s customers', () => {
    const html = render({ customerFacing: true });
    expect(html).toContain('>H</span>');
    expect(html).not.toContain(RIBBONS);
  });
});
