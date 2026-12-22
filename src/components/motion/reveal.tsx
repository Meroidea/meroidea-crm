'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

type RevealProps = {
  children: ReactNode;
  className?: string;
  /** Stagger, in milliseconds, applied after the element scrolls into view. */
  delay?: number;
  /** Resting tilt the card straightens out of, echoing a fanned deck. */
  tilt?: number;
  style?: CSSProperties;
};

/**
 * Plays a fade-and-rise entrance once, the first time the element is scrolled into view.
 * The animation itself lives in globals.css so it can be disabled for prefers-reduced-motion
 * and for readers without scripting. While the state is `pending` the page's scripts have not run
 * yet; if they never do, the CSS shows the content by itself after a moment.
 */
export function Reveal({ children, className, delay = 0, tilt = 0, style }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'pending' | 'false' | 'true' | 'shown'>('pending');

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      (entries) => {
        // The scripts arrived after the text had already shown itself: leave it as it is.
        if (getComputedStyle(element).opacity !== '0') {
          setState('shown');
          observer.disconnect();
        } else if (entries.some((entry) => entry.isIntersecting)) {
          setState('true');
          observer.disconnect();
        } else {
          setState('false');
        }
      },
      { rootMargin: '-80px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-visible={state}
      className={cn('reveal', className)}
      style={
        { '--reveal-delay': `${delay}ms`, '--reveal-tilt': `${tilt}deg`, ...style } as CSSProperties
      }
    >
      {children}
    </div>
  );
}
