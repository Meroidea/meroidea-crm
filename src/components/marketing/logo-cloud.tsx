import Image from 'next/image';

export type ClientLogo = { name: string; src: string };

/*
 * The businesses shown on the home page, each a real client that has agreed in writing to be shown.
 * To add one, put its own logo file (SVG, or PNG with a clear background) in public/logos/clients
 * and add a line: { name: 'Business name', src: '/logos/clients/business-name.svg' }.
 * The numbers in the title must be true on the day the first logo is added.
 * While the list is empty the live site shows no strip (ADR-127).
 */
export const CLIENTS: ClientLogo[] = [];

/** Invented companies, to see the strip while developing. Never shown on a built site. */
export const SAMPLES: ClientLogo[] = [
  { name: 'Acme Group', src: '/logos/acme.png' },
  { name: 'Northwind', src: '/logos/northwind.png' },
  { name: 'Lumen Studio', src: '/logos/lumen.png' },
  { name: 'Harbour Logistics', src: '/logos/harbour.png' },
  { name: 'Beacon Health', src: '/logos/beacon.png' },
  { name: 'Cedarline', src: '/logos/cedarline.png' },
  { name: 'Vantage Partners', src: '/logos/vantage.png' },
  { name: 'Kestrel Freight', src: '/logos/kestrel.png' },
  { name: 'Orbit Labs', src: '/logos/orbit.png' },
  { name: 'Meridian Group', src: '/logos/meridian.png' },
];

// One loop is always wider than the page, so a short list repeats instead of leaving a gap.
const MIN_TILES = 12;
const SECONDS_PER_TILE = 4;

export function LogoCloud({
  clients = CLIENTS,
  showSamples = process.env.NODE_ENV === 'development',
}: {
  clients?: ClientLogo[];
  showSamples?: boolean;
}) {
  const samples = clients.length === 0;
  if (samples && !showSamples) return null;
  const logos = samples ? SAMPLES : clients;

  const repeats = Math.ceil(MIN_TILES / logos.length);
  const loop = Array.from({ length: repeats }, () => logos).flat();
  // The loop is drawn twice, so moving by half its width ends exactly where it began.
  const tiles = [...loop, ...loop];

  return (
    <section
      aria-labelledby="clients-title"
      className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-8 sm:pb-32"
    >
      <h2 id="clients-title" className="text-center text-xl font-semibold text-primary">
        25+ Businesses with 300+ active employees trust us
      </h2>
      {samples && (
        <p className="mt-2 text-center text-sm text-muted-foreground">
          Sample logos, not shown on the live site
        </p>
      )}
      <div className="group mt-8 overflow-hidden mask-[linear-gradient(to_right,transparent,#000_7%,#000_93%,transparent)]">
        <ul
          className="marquee flex w-max"
          style={{ animationDuration: `${loop.length * SECONDS_PER_TILE}s` }}
        >
          {tiles.map((logo, index) => {
            const repeated = index >= logos.length;
            return (
              // The gap is padding on every tile, so the space where the loop joins is the same too.
              <li
                key={index}
                aria-hidden={repeated || undefined}
                className={`shrink-0 px-5 sm:px-7 ${repeated ? 'motion-reduce:hidden' : ''}`}
              >
                <Image
                  src={logo.src}
                  alt={repeated ? '' : logo.name}
                  width={320}
                  height={112}
                  className="h-12 w-34 object-contain sm:h-14 sm:w-40"
                />
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
