'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import { isBuiltOnce } from '@/lib/script-policy';

/**
 * A browser keeps the script policy of the page it loaded, however far someone then clicks. So
 * going from the home page into the workspace loads afresh, once, to pick up the workspace's own
 * stricter policy (ADR-144).
 */
export function FreshPage() {
  const pathname = usePathname();
  useEffect(() => {
    // Where this document came from. After the reload it is the new address, so this runs once.
    const loaded = performance.getEntriesByType('navigation')[0]?.name;
    if (!loaded) return;
    if (isBuiltOnce(new URL(loaded).pathname) && !isBuiltOnce(pathname)) window.location.reload();
  }, [pathname]);
  return null;
}
