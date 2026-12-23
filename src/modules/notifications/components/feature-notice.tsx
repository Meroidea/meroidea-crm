'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { markNotificationReadAction } from '@/modules/notifications/actions';

/** Tells a business's Admin which features were switched on, until they act on it or dismiss it. */
export function FeatureNotice({
  notices,
}: {
  notices: { id: string; title: string; body: string | null; url: string | null }[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const latest = notices[0];
  if (!latest) return null;
  const next = latest.url?.startsWith('/') ? latest.url : null;

  const close = (then: string | null) =>
    startTransition(async () => {
      await Promise.all(notices.map((notice) => markNotificationReadAction({ id: notice.id })));
      if (then) router.push(then);
      else router.refresh();
    });

  return (
    <Notice
      tone="info"
      role="status"
      title={notices.map((notice) => (
        <p key={notice.id}>{notice.title}</p>
      ))}
      action={
        <>
          {next && (
            <Button size="sm" disabled={isPending} onClick={() => close(next)}>
              Review role access
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={isPending} onClick={() => close(null)}>
            Dismiss
          </Button>
        </>
      }
    >
      {latest.body}
    </Notice>
  );
}
