/**
 * An example written inside an empty box moves up onto the box's top line as soon as someone
 * types (ADR-145), so it is still there to check against. The box needs a wrapper to hold it;
 * the classes that place or size the box go on that wrapper, and the rest stay on the box.
 */
const PLACES =
  /^(?:[a-z0-9-]+:|\[[^\]]+\]:)*-?(?:w|min-w|max-w|flex|grow|shrink|basis|order|self|justify-self|col|row|m|mx|my|mt|mr|mb|ml|hidden|block|sr-only|not-sr-only)(?:-|$)/;
const STAYS = /^(?:[a-z0-9-]+:)*(?:flex|block)$/;

export function splitPlacement(className: string | undefined): { place: string; box: string } {
  const place: string[] = [];
  const box: string[] = [];
  for (const name of (className ?? '').split(/\s+/).filter(Boolean)) {
    (PLACES.test(name) && !STAYS.test(name) ? place : box).push(name);
  }
  return { place: place.join(' '), box: box.join(' ') };
}
