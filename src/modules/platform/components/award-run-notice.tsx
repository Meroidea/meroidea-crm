import { Notice } from '@/components/ui/notice';
import { formatDateTime } from '@/lib/format';
import type { AwardRunStatus } from '@/modules/hiring/award-run-status';

const SYDNEY = { tenant: { timezone: 'Australia/Sydney' } };

/** How the daily award rates check went (ADR-142). A failure is said here, not only in a log. */
export function AwardRunNotice({ status }: { status: AwardRunStatus | null }) {
  if (!status) return null;
  const copies = `Full copies are held for ${status.held} of ${status.listed} awards. The rest are read from Fair Work when someone needs them.`;

  if (status.state === 'ok') {
    return (
      <p className="text-sm text-muted-foreground">
        Award rates were last checked {formatDateTime(SYDNEY, status.ranAt)}, Sydney time. {copies}
      </p>
    );
  }
  return (
    <Notice
      tone="warning"
      title={
        <h2>
          {status.state === 'failed'
            ? 'The last award rates check did not finish'
            : 'Award rates have not been checked today'}
        </h2>
      }
    >
      <p>
        {status.state === 'failed'
          ? `Fair Work’s pay database did not answer everything${
              status.failed.length > 0 ? `, including ${status.failed.join(', ')}` : ''
            }. Rates already saved are still used, and the next daily check carries on from there.`
          : 'The daily check has not run for more than a day. Rates already saved are still used.'}
      </p>
      {status.state === 'failed' && status.reason && (
        <p className="mt-2 break-words">Its answer: {status.reason}</p>
      )}
      <p className="mt-2">{copies}</p>
    </Notice>
  );
}
