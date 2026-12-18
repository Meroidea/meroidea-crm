import { readFrontDoorLogo } from '@/modules/settings/public';

/**
 * A business's logo, for its sign-in page, its sidebar and its emails (ADR-113). Public on
 * purpose, like the sign-in page itself, but only for an open business. Unknown, closed and
 * logo-less businesses all get the same plain 404.
 */
export async function GET(request: Request, { params }: RouteContext<'/api/brand/[slug]/logo'>) {
  const { slug } = await params;
  const logo = await readFrontDoorLogo(slug);
  if (!logo) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  // A link naming the current version may be cached: the next logo gets a new version.
  const versioned = new URL(request.url).searchParams.get('v') === logo.version;
  return new Response(Buffer.from(logo.bytes), {
    headers: {
      'Content-Type': logo.contentType,
      'Content-Length': String(logo.bytes.byteLength),
      'Cache-Control': versioned ? 'public, max-age=86400' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}
