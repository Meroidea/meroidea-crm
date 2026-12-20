import 'server-only';

import { notFound } from 'next/navigation';

import type { TenantContext } from '@/server/context';

import {
  groupedSettingsSections,
  sectionAllowed,
  settingsSection,
  type SettingsAccess,
} from './sections';

/** What this person may reach in Settings (ADR-119). */
export function settingsAccess(ctx: TenantContext): SettingsAccess {
  return {
    permissions: new Set(ctx.grants.keys()),
    features: ctx.tenant.features,
    isAdmin: ctx.roleKey === 'owner',
  };
}

export function settingsMenu(ctx: TenantContext) {
  return groupedSettingsSections(settingsAccess(ctx));
}

/**
 * A settings page this person may not open is "not found", as any page outside their reach.
 * Their actions check the permission again: this only keeps the page itself out of reach.
 */
export function requireSettingsSection(ctx: TenantContext, key: string): void {
  if (!sectionAllowed(settingsSection(key), settingsAccess(ctx))) notFound();
}
