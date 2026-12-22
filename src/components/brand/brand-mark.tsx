import { MeroideaMark } from '@/components/brand/meroidea-logo';
import { cn } from '@/lib/utils';
import { brandThemeCss, logoHref, normalizeBrandColor, readableTextOn } from '@/lib/tenant/brand';

/**
 * The business's logo, or its initial on its brand colour (ADR-113), or Meroidea's logo when it
 * has set neither (ADR-122). The logo is served by our own route only, so no other site's picture
 * can appear here. `customerFacing` pages show the initial instead of Meroidea's logo: a
 * business's customers deal with the business and may never have heard of Meroidea.
 */
export function BrandMark({
  name,
  slug,
  logoVersion,
  color,
  customerFacing = false,
  className,
}: {
  name: string;
  slug: string;
  logoVersion: string | null;
  color: string | null;
  customerFacing?: boolean;
  className?: string;
}) {
  if (logoVersion) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a small first-party logo; next/image adds nothing here
      <img
        src={logoHref(slug, logoVersion)}
        alt=""
        className={cn('shrink-0 rounded-md object-contain', className)}
      />
    );
  }
  const hex = normalizeBrandColor(color);
  if (!hex && !customerFacing) {
    return (
      <MeroideaMark
        motion="once"
        className={cn('items-center justify-center rounded-md', className)}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center rounded-md font-semibold',
        !hex && 'bg-primary text-primary-foreground',
        className,
      )}
      style={hex ? { backgroundColor: hex, color: readableTextOn(hex) } : undefined}
    >
      {name.trim().charAt(0).toUpperCase() || 'M'}
    </span>
  );
}

/** Makes the brand colour the page's primary colour, when it reads well enough (see brand.ts). */
export function BrandTheme({ color }: { color: string | null }) {
  const css = brandThemeCss(color);
  return css ? <style>{css}</style> : null;
}
