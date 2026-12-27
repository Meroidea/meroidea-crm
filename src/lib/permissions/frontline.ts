import type { PermissionKey } from './catalog';

/** What a person needs for their own shift, leave and training: the kiosk's sections (ADR-116). */
export const KIOSK_PERMISSIONS = [
  'timesheets.clock',
  'rosters.view',
  'timeoff.request',
  'training.learn',
] as const satisfies readonly PermissionKey[];

/** Self-service permissions that do not make someone office staff. */
const SELF_SERVICE: ReadonlySet<string> = new Set<string>([
  ...KIOSK_PERMISSIONS,
  'expenses.submit',
  'concerns.raise',
  'ai.use',
  'portal.share',
  'calendar.view',
  'calendar.create',
]);

/**
 * True for someone whose role only covers their own work (a frontline role): they land on the
 * kiosk instead of the dashboard. Anyone holding a single other permission keeps the dashboard.
 */
export function isFrontlineOnly(granted: Iterable<string>): boolean {
  let kiosk = false;
  for (const permission of granted) {
    if (!SELF_SERVICE.has(permission)) return false;
    if ((KIOSK_PERMISSIONS as readonly string[]).includes(permission)) kiosk = true;
  }
  return kiosk;
}
