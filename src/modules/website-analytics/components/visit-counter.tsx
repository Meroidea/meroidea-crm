'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import { countPage, countStep } from '../visit';

/** Counts website pages and whether the contact form came into view (ADR-149). Draws nothing. */
export function VisitCounter() {
  const pathname = usePathname();

  useEffect(() => {
    countPage(pathname);
    const contact = document.getElementById('contact');
    if (!contact) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        countStep('contact_seen');
        observer.disconnect();
      },
      // The top of the section well into the screen, not a sliver at its edge.
      { rootMargin: '0px 0px -35% 0px' },
    );
    observer.observe(contact);
    return () => observer.disconnect();
  }, [pathname]);

  return null;
}
