import { hasPermission, type TenantContext } from '@/server/context';

/**
 * What the person's calendar feed holds, in words, or null when they cannot have one: it would
 * always be empty, or they are on a support visit, whose links are never answered (public.ts).
 */
export function feedIncludes(ctx: TenantContext): string | null {
  if (ctx.isSupport) return null;
  const parts = [
    hasPermission(ctx, 'calendar.view') ? 'calendar dates' : null,
    hasPermission(ctx, 'tasks.view') ? 'tasks' : null,
    hasPermission(ctx, 'rosters.view') ? 'shifts' : null,
  ].filter((part) => part !== null);
  return parts.length === 0
    ? null
    : `your ${new Intl.ListFormat('en-AU', { type: 'conjunction' }).format(parts)}`;
}
