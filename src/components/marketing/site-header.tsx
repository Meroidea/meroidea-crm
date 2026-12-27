'use client';

import Link from 'next/link';

import { MeroideaLogo } from '@/components/brand/meroidea-logo';
import { MobileMenu } from '@/components/marketing/mobile-menu';

import { useScrolled } from '@/components/motion/use-scrolled';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const NAV_LINKS = [
  { href: '/#product', label: 'Product' },
  { href: '/#features', label: 'Features' },
  { href: '/#about', label: 'About' },
  { href: '/#contact', label: 'Contact' },
];

export function SiteHeader() {
  const scrolled = useScrolled();

  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b transition-[background-color,border-color] duration-500 ease-out',
        scrolled
          ? 'border-border bg-background/80 backdrop-blur-xl'
          : 'border-transparent bg-transparent',
      )}
    >
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-8">
        <Link href="/" className="shrink-0">
          <MeroideaLogo height={27} />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="relative rounded-md px-3 py-2 text-sm font-bold tracking-wide text-muted-foreground uppercase transition-colors after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:origin-left after:scale-x-0 after:rounded-full after:bg-logo-orange after:transition-transform after:duration-300 hover:text-primary hover:after:scale-x-100 focus-visible:text-primary focus-visible:after:scale-x-100 motion-reduce:after:transition-none"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-1">
          {/* Handed over from the hero: the call to action flies up here once the reader scrolls. */}
          <div
            inert={!scrolled}
            aria-hidden={!scrolled}
            className={cn(
              'flex items-center gap-1 transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none max-[359px]:hidden',
              scrolled
                ? 'translate-y-0 scale-100 opacity-100'
                : 'pointer-events-none -translate-y-3 scale-95 opacity-0',
            )}
          >
            <Button asChild size="lg">
              <Link href="/#contact">Talk to us</Link>
            </Button>
          </div>

          <Button
            asChild
            variant="ghost"
            size="lg"
            className="hidden font-semibold text-logo-orange hover:text-logo-orange lg:inline-flex"
          >
            <Link href="/login">Sign in</Link>
          </Button>

          {/* Phones and small tablets have no room for the nav row, so the same links live in a slide-in panel. */}
          <MobileMenu />
        </div>
      </div>
    </header>
  );
}
