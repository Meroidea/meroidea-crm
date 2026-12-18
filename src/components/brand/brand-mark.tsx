import { cn } from '@/lib/utils';
import { brandThemeCss, logoHref, normalizeBrandColor, readableTextOn } from '@/lib/tenant/brand';

/**
 * The business's logo, or its initial on its brand colour (ADR-113). The logo is served by our
 * own route only, so no other site's picture can appear here.
 */
export function BrandMark({
  name,
  slug,
  logoVersion,
  color,
  className,
}: {
  name: string;
  slug: string;
  logoVersion: string | null;
  color: string | null;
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
