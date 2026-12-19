import { describe, expect, it } from 'vitest';

import { DEFAULT_ROLES } from '@/lib/permissions/catalog';
import { isFrontlineOnly, KIOSK_PERMISSIONS } from '@/lib/permissions/frontline';

const grantsOf = (key: string) =>
  Object.keys(DEFAULT_ROLES.find((role) => role.key === key)?.grants ?? {});

describe('isFrontlineOnly', () => {
  it('sends a role with only shift, leave and training permissions to the kiosk', () => {
    expect(isFrontlineOnly(KIOSK_PERMISSIONS)).toBe(true);
    expect(isFrontlineOnly(['timesheets.clock'])).toBe(true);
    expect(isFrontlineOnly(['rosters.view', 'expenses.submit', 'concerns.raise', 'ai.use'])).toBe(
      true,
    );
  });

  it('keeps the dashboard for anyone holding one office permission', () => {
    expect(isFrontlineOnly([...KIOSK_PERMISSIONS, 'contacts.view'])).toBe(false);
    expect(isFrontlineOnly(['timesheets.clock', 'tasks.view'])).toBe(false);
  });

  it('keeps the dashboard for a role with no kiosk permission at all', () => {
    expect(isFrontlineOnly([])).toBe(false);
    expect(isFrontlineOnly(['expenses.submit', 'concerns.raise'])).toBe(false);
  });

  it('never redirects the default Admin, Manager or Staff roles', () => {
    for (const key of ['owner', 'manager', 'member']) {
      expect(isFrontlineOnly(grantsOf(key))).toBe(false);
    }
  });
});
