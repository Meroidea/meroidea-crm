import type { Metadata } from 'next';

import { MeroideaMark } from '@/components/brand/meroidea-logo';
import { BrandTheme } from '@/components/brand/brand-mark';
import { DotBackground } from '@/components/layout/dot-background';
import { findFrontDoor } from '@/modules/settings/public';

// A business's sign-in page is for its own people; it has no place in search results.
export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * A business's own front door (ADR-113): its colour on everything below, and nothing of the
 * Meroidea marketing site. An unknown or closed business gets Meroidea's plain look instead.
 */
export default async function FrontDoorLayout({ children, params }: LayoutProps<'/w/[slug]'>) {
  const door = await findFrontDoor((await params).slug);
  return (
    <div className="relative isolate flex min-h-svh flex-col items-center justify-center gap-6 px-4 py-12">
      <BrandTheme color={door?.color ?? null} />
      <DotBackground />
      {children}
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <MeroideaMark height={12} />
        Powered by Meroidea
      </p>
    </div>
  );
}
