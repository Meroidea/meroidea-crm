import { describe, expect, it } from 'vitest';

import { FEATURE_KEYS } from '@/lib/features';
import {
  ADMIN_ONLY_PERMISSIONS,
  DEFAULT_ROLES,
  PERMISSION_KEYS,
  isAdminOnly,
} from '@/lib/permissions/catalog';
import {
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  groupedSettingsSections,
  settingsSection,
  settingsSectionsFor,
  type SettingsAccess,
} from '@/modules/settings/sections';

const everyFeature = [...FEATURE_KEYS];

function accessFor(roleKey: string, features: readonly string[] = everyFeature): SettingsAccess {
  const role = DEFAULT_ROLES.find((candidate) => candidate.key === roleKey);
  if (!role) throw new Error(`no role ${roleKey}`);
  return {
    permissions: new Set(Object.keys(role.grants)),
    features,
    isAdmin: roleKey === 'owner',
  };
}

const keysFor = (access: SettingsAccess) =>
  settingsSectionsFor(access).map((section) => section.key);

describe('the settings catalogue (ADR-119)', () => {
  it('gives every page its own key and address under /settings, in a known group', () => {
    const groups = new Set(SETTINGS_GROUPS.map((group) => group.key));
    expect(new Set(SETTINGS_SECTIONS.map((section) => section.key)).size).toBe(
      SETTINGS_SECTIONS.length,
    );
    expect(new Set(SETTINGS_SECTIONS.map((section) => section.href)).size).toBe(
      SETTINGS_SECTIONS.length,
    );
    for (const section of SETTINGS_SECTIONS) {
      expect(section.href.startsWith('/settings/'), section.key).toBe(true);
      expect(groups.has(section.group), section.key).toBe(true);
      expect(section.description.length, section.key).toBeGreaterThan(0);
      if (section.permission) expect(PERMISSION_KEYS).toContain(section.permission);
    }
  });

  it('keeps Automations out of Settings and Webhooks in it', () => {
    expect(SETTINGS_SECTIONS.some((section) => section.href.includes('automations'))).toBe(false);
    expect(settingsSection('webhooks').href).toBe('/settings/webhooks');
  });

  it('refuses an unknown page key', () => {
    expect(() => settingsSection('nope')).toThrow();
  });
});

describe('who sees which settings', () => {
  it('shows staff only their own account', () => {
    expect(keysFor(accessFor('member'))).toEqual(['profile']);
  });

  it('shows a manager their account and the helpdesk targets, but no business setup or audit log', () => {
    const keys = keysFor(accessFor('manager'));
    expect(keys).toContain('profile');
    expect(keys).toContain('helpdesk');
    for (const hidden of ['business', 'team', 'roles', 'webhooks', 'audit-log']) {
      expect(keys).not.toContain(hidden);
    }
  });

  it('shows the Admin every page, the audit log included', () => {
    expect(keysFor(accessFor('owner'))).toEqual(SETTINGS_SECTIONS.map((section) => section.key));
  });

  it('hides the audit log from anyone but the Admin, even holding audit.view', () => {
    const notAdmin: SettingsAccess = {
      permissions: new Set(PERMISSION_KEYS),
      features: everyFeature,
      isAdmin: false,
    };
    expect(keysFor(notAdmin)).not.toContain('audit-log');
  });

  it('hides pages whose feature is off and renames Leads when only sources remain', () => {
    const contactsOnly = settingsSectionsFor(accessFor('owner', ['contacts']));
    const keys = contactsOnly.map((section) => section.key);
    for (const hidden of ['pipelines', 'checklists', 'forms', 'channels', 'books', 'webhooks']) {
      expect(keys).not.toContain(hidden);
    }
    expect(contactsOnly.find((section) => section.key === 'leads')?.title).toBe('Sources');
  });

  it('leaves out groups with nothing in them', () => {
    const groups = groupedSettingsSections(accessFor('member', []));
    expect(groups.map((group) => group.key)).toEqual(['account']);
    expect(groups[0]?.sections.map((section) => section.key)).toEqual(['profile']);
  });
});

describe('admin-only permissions', () => {
  it('lists the audit log, and no default role but the Admin holds one', () => {
    expect(ADMIN_ONLY_PERMISSIONS).toContain('audit.view');
    expect(isAdminOnly('audit.view')).toBe(true);
    expect(isAdminOnly('settings.manage')).toBe(false);
    for (const role of DEFAULT_ROLES.filter((candidate) => candidate.key !== 'owner')) {
      for (const permission of ADMIN_ONLY_PERMISSIONS) {
        expect(Object.keys(role.grants), role.key).not.toContain(permission);
      }
    }
  });
});
