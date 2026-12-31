'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/button';

/**
 * Shown when a page in the workspace breaks. A page someone may not open answers "not found"
 * instead (not-found.tsx), so this always means a fault. Its details never reach the browser.
 */
export default function WorkspaceError({ retry }: { error: Error; retry: () => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-20 text-center">
      <h1 className="text-xl font-semibold">This page could not be opened</h1>
      <p className="text-sm text-muted-foreground">
        Something went wrong on our side. Try again; if it keeps happening, tell your workspace
        admin which page it was.
      </p>
      <div className="mt-2 flex gap-2">
        <Button asChild>
          <Link href="/dashboard">Back to the dashboard</Link>
        </Button>
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      </div>
    </div>
  );
}
