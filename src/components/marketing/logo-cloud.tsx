import {
  GraduationCap,
  Plane,
  ShoppingBasket,
  Store,
  Utensils,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import Image from 'next/image';
import type { ReactNode } from 'react';

export type ClientLogo = { name: string; src: string };

/*
 * The businesses shown on the home page, each a real client that has agreed in writing to be shown.
 * To add one, put its own logo file (SVG, or PNG with a clear background) in public/logos/clients
 * and add a line: { name: 'Business name', src: '/logos/clients/business-name.svg' }.
 * The numbers in CLIENTS_TITLE must be true on the day the first logo is added.
 * While the list is empty the strip shows the kinds of business Meroidea is for (ADR-127).
 */
export const CLIENTS: ClientLogo[] = [];
export const CLIENTS_TITLE = '25+ Businesses with 300+ active employees trust us';

const BUSINESS_TYPES: { name: string; icon: LucideIcon }[] = [
  { name: 'Restaurants', icon: Utensils },
  { name: 'Grocery stores', icon: ShoppingBasket },
  { name: 'Retail shops', icon: Store },
  { name: 'Education consultancies', icon: GraduationCap },
  { name: 'Migration consultancies', icon: Plane },
  { name: 'Service businesses', icon: Wrench },
];

// One loop is always wider than the page, so a short list repeats instead of leaving a gap.
const MIN_TILES = 12;
const SECONDS_PER_TILE = 4;

export function LogoCloud({ clients = CLIENTS }: { clients?: ClientLogo[] }) {
  if (clients.length > 0) {
    return (
      <Strip title={CLIENTS_TITLE} count={clients.length}>
        {(index, repeated) => (
          <Image
            src={clients[index]!.src}
            alt={repeated ? '' : clients[index]!.name}
            width={320}
            height={112}
            className="h-12 w-34 object-contain sm:h-14 sm:w-40"
          />
        )}
      </Strip>
    );
  }

  return (
    <Strip title="Built for businesses like yours" count={BUSINESS_TYPES.length}>
      {(index) => {
        const { name, icon: Icon } = BUSINESS_TYPES[index]!;
        return (
          <div className="flex h-12 items-center gap-3 sm:h-14">
            <Icon aria-hidden className="size-6 shrink-0 text-logo-orange" />
            <span className="font-semibold whitespace-nowrap text-primary">{name}</span>
          </div>
        );
      }}
    </Strip>
  );
}

function Strip({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: (index: number, repeated: boolean) => ReactNode;
}) {
  const loop = Math.ceil(MIN_TILES / count) * count;

  return (
    <section
      aria-labelledby="clients-title"
      className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-8 sm:pb-32"
    >
      <h2 id="clients-title" className="text-center text-xl font-semibold text-primary">
        {title}
      </h2>
      <div className="group mt-8 overflow-hidden mask-[linear-gradient(to_right,transparent,#000_7%,#000_93%,transparent)]">
        <ul
          className="marquee flex w-max"
          style={{ animationDuration: `${loop * SECONDS_PER_TILE}s` }}
        >
          {/* The loop is drawn twice, so moving by half its width ends exactly where it began. */}
          {Array.from({ length: loop * 2 }, (_, index) => {
            const repeated = index >= count;
            return (
              // The gap is padding on every tile, so the space where the loop joins is the same too.
              <li
                key={index}
                aria-hidden={repeated || undefined}
                className={`shrink-0 px-5 sm:px-7 ${repeated ? 'motion-reduce:hidden' : ''}`}
              >
                {children(index % count, repeated)}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
