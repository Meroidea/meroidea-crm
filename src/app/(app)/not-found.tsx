import Link from 'next/link';

import { Button } from '@/components/ui/button';

/**
 * A 404 inside the workspace, with its sidebar still there: a record that is gone, a page whose
 * feature is not switched on, or one the person may not open. It never says which.
 */
export default function WorkspaceNotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-20 text-center">
      <h1 className="text-xl font-semibold">This page isn’t available</h1>
      <p className="text-sm text-muted-foreground">
        It may have been removed, it may not be part of your workspace, or you may not have access
        to it. If you think you should, ask your workspace admin.
      </p>
      <Button asChild className="mt-2">
        <Link href="/dashboard">Back to the dashboard</Link>
      </Button>
    </div>
  );
}
