import { hasPermission, type TenantContext } from '@/server/context';

/** What the person's calendar feed holds, in words, or null when it would always be empty. */
export function feedIncludes(ctx: TenantContext): string | null {
  const parts = [
    hasPermission(ctx, 'calendar.view') ? 'calendar dates' : null,
    hasPermission(ctx, 'tasks.view') ? 'tasks' : null,
    hasPermission(ctx, 'rosters.view') ? 'shifts' : null,
  ].filter((part) => part !== null);
  return parts.length === 0
    ? null
    : `your ${new Intl.ListFormat('en-AU', { type: 'conjunction' }).format(parts)}`;
}
