'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useLayoutEffect, useRef } from 'react';

const STORE = 'meroidea:scroll';
const MOVED = 'meroidea:moved';
const KEEP = 60;
/** How long a page may take to fill in before its old place is given up on. */
const PATIENCE = 4000;

type Spot = { y: number; parts?: Record<string, [number, number]> };

function read(): Record<string, Spot> {
  try {
    return JSON.parse(window.sessionStorage.getItem(STORE) ?? '{}') as Record<string, Spot>;
  } catch {
    return {};
  }
}

/** The address of the screen just before this one, when a link or a save led from it to here. */
let previous: string | null = null;

/** Whether the screen before this one, in this tab, was one of ours. */
export function cameFromHere(): boolean {
  // The browser's own answer, where it gives one: it counts only this site's screens.
  const own = (window as { navigation?: { canGoBack?: boolean } }).navigation?.canGoBack;
  if (own !== undefined) return own;
  try {
    return window.history.length > 1 && window.sessionStorage.getItem(MOVED) === '1';
  } catch {
    return false;
  }
}

/**
 * Going back puts people exactly where they were (ADR-145), even when the page takes a moment to
 * fill in. Remembers how far down each screen was, and any part marked `data-keep-scroll="name"`,
 * for this tab only. Restores on Back and Forward; a link to the same page still starts at the top.
 */
function Memory() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const here = search ? `${pathname}?${search}` : pathname;
  const shown = useRef(here);
  const returning = useRef(false);
  const spots = useRef<Record<string, Spot>>({});

  useEffect(() => {
    spots.current = read();
    const save = () => {
      const entries = Object.entries(spots.current).slice(-KEEP);
      try {
        window.sessionStorage.setItem(STORE, JSON.stringify(Object.fromEntries(entries)));
      } catch {
        // Private browsing or full storage: the page still works, it only forgets.
      }
    };
    const onScroll = (event: Event) => {
      // Between pressing Back and the page changing, the browser moves the old page about.
      if (returning.current) return;
      const target = event.target;
      const spot = spots.current[shown.current] ?? { y: 0 };
      // Written last, so the oldest screens are the ones forgotten.
      delete spots.current[shown.current];
      spots.current[shown.current] = spot;
      if (target instanceof HTMLElement && target.dataset.keepScroll) {
        spot.parts = {
          ...spot.parts,
          [target.dataset.keepScroll]: [target.scrollLeft, target.scrollTop],
        };
      } else if (target === document) {
        spot.y = window.scrollY;
      }
    };
    const onReturn = () => {
      returning.current = true;
      save();
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('popstate', onReturn);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('popstate', onReturn);
      window.removeEventListener('pagehide', save);
      save();
    };
  }, []);

  useLayoutEffect(() => {
    const changed = shown.current !== here;
    if (changed) {
      previous = returning.current ? null : shown.current;
      try {
        window.sessionStorage.setItem(MOVED, '1');
      } catch {
        // As above.
      }
    }
    shown.current = here;
    if (!returning.current) return;
    const spot = spots.current[here];
    if (!spot) {
      returning.current = false;
      return;
    }

    const started = performance.now();
    let frame = 0;
    const stop = () => {
      window.cancelAnimationFrame(frame);
      returning.current = false;
      for (const name of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) {
        window.removeEventListener(name, stop);
      }
    };
    const step = () => {
      window.scrollTo({ top: spot.y, behavior: 'instant' });
      let settled = Math.abs(window.scrollY - spot.y) < 2;
      for (const [name, [left, top]] of Object.entries(spot.parts ?? {})) {
        const part = document.querySelector<HTMLElement>(
          `[data-keep-scroll="${CSS.escape(name)}"]`,
        );
        part?.scrollTo({ left, top, behavior: 'instant' });
        settled &&= Boolean(
          part && Math.abs(part.scrollLeft - left) < 2 && Math.abs(part.scrollTop - top) < 2,
        );
      }
      if (settled || performance.now() - started > PATIENCE) {
        // One more frame, so the scrolling just done is not taken for the person's own.
        frame = window.requestAnimationFrame(stop);
        return;
      }
      frame = window.requestAnimationFrame(step);
    };
    // The moment the person moves the page themselves, it is theirs.
    for (const name of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) {
      window.addEventListener(name, stop, { passive: true });
    }
    step();
    return stop;
  }, [here]);

  return null;
}

/**
 * Leaving a form (ADR-145) so that Back never lands on the form again. `saved` shows the record:
 * by stepping back to it when that is where the form was opened, otherwise in the form's place.
 * `cancel` returns to the screen before, or to `fallback` when there was none.
 */
export function useLeaveForm() {
  const router = useRouter();
  return {
    saved: (href: string) => {
      if (previous?.split('?')[0] === href && cameFromHere()) router.back();
      else router.replace(href);
    },
    cancel: (fallback: string) => {
      if (cameFromHere()) router.back();
      else router.replace(fallback);
    },
  };
}

export function ScrollMemory() {
  return (
    <Suspense fallback={null}>
      <Memory />
    </Suspense>
  );
}
