'use client';

import Link from 'next/link';

import { useScrolled } from '@/components/motion/use-scrolled';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The centred call to action, which hands itself over to the header on first scroll.
 * It fades and lifts away without giving up its space: collapsing the row would re-lay-out the
 * whole page for half a second, right as the tablet below starts to move.
 */
export function HeroCta() {
  const scrolled = useScrolled();

  return (
    <div
      inert={scrolled}
      aria-hidden={scrolled}
      className={cn(
        'transition-[opacity,transform] duration-500 ease-out will-change-[opacity,transform] motion-reduce:transition-none',
        scrolled
          ? 'pointer-events-none -translate-y-4 scale-95 opacity-0'
          : 'translate-y-0 scale-100 opacity-100',
      )}
    >
      <Button asChild size="lg">
        <Link href="#contact">Talk to us</Link>
      </Button>
    </div>
  );
}
