import Link from 'next/link';

import { MeroideaLogo, MeroideaWordmark } from '@/components/brand/meroidea-logo';

/* Only links to pages and sections that exist today, never placeholders that go nowhere. */
const COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: 'Product',
    links: [
      { href: '/#product', label: 'Overview' },
      { href: '/#features', label: 'Features' },
      { href: '/login', label: 'Sign in' },
    ],
  },
  {
    title: 'Company',
    links: [
      { href: '/#about', label: 'About us' },
      { href: '/#contact', label: 'Contact' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: '/privacy', label: 'Privacy policy' },
      { href: '/terms', label: 'Terms of use' },
    ],
  },
];

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-8 overflow-hidden border-t bg-[color-mix(in_srgb,var(--foreground)_6%,var(--background))]">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 py-14 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="col-span-2 max-w-sm lg:col-span-1 lg:max-w-xs">
            <Link href="/" className="inline-flex">
              <MeroideaLogo height={27} motion="still" />
            </Link>
            <p className="mt-4 text-sm text-muted-foreground">
              Business software made in Sydney, Australia. Our database and customer files are
              stored here too.
            </p>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <h3 className="text-sm font-semibold">{column.title}</h3>
              <ul className="mt-4 flex flex-col gap-3">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-foreground/80 underline-offset-4 transition-colors hover:text-primary hover:underline"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <p className="border-t border-foreground/10 py-6 text-sm text-muted-foreground">
          © {year} Meroidea. All rights reserved.
        </p>
      </div>

      {/* Oversized wordmark, cropped by the bottom edge. Decorative. */}
      <MeroideaWordmark
        color="var(--foreground)"
        className="pointer-events-none mx-auto -mb-[3%] block h-auto w-[94%] max-w-6xl [mask-image:linear-gradient(to_bottom,black,transparent)] opacity-15 select-none"
      />
    </footer>
  );
}
