import { describe, expect, it } from 'vitest';

import { NAVIGATION } from '@/components/layout/navigation';
import {
  BUSINESS_TYPES,
  FEATURE_KEYS,
  FEATURES,
  LEGACY_FEATURES,
  MODULES,
  featureForPermission,
  isFeatureKey,
  permissionAvailable,
  withoutDependents,
  withPrerequisites,
  type FeatureKey,
} from '@/lib/features';

describe('the module catalogue (ADR-118)', () => {
  it('has nine modules, each with sub-modules, and every key used once', () => {
    expect(MODULES).toHaveLength(9);
    for (const group of MODULES) expect(group.features.length).toBeGreaterThan(0);
    expect(new Set(FEATURE_KEYS).size).toBe(FEATURE_KEYS.length);
  });

  it('names only real sub-modules as prerequisites, with no loops', () => {
    for (const feature of FEATURES) {
      for (const needed of feature.requires) expect(isFeatureKey(needed)).toBe(true);
      // Following the prerequisites from a sub-module never comes back to it.
      const reached = withPrerequisites(feature.requires);
      expect(reached).not.toContain(feature.key);
    }
  });

  it('gives every sidebar item outside the permanent ones a sub-module of its own module', () => {
    const permanent = new Set(['/dashboard', '/my-day', '/kiosk']);
    const moduleOf = new Map(FEATURES.map((feature) => [feature.key, feature.module]));
    const moduleByTitle: Record<string, string> = {
      Sales: 'sales',
      Communication: 'communication',
      Work: 'work',
      'Customer care': 'customer_care',
      People: 'people',
      Stock: 'stock',
      Finance: 'finance',
      Insight: 'insight',
      Automations: 'tools',
    };
    for (const group of NAVIGATION) {
      for (const item of group.items) {
        if (permanent.has(item.href) || !item.available) continue;
        expect(item.feature, item.href).toBeDefined();
        const keys = Array.isArray(item.feature) ? item.feature : [item.feature];
        for (const key of keys) {
          expect(moduleOf.get(key as FeatureKey), item.href).toBe(moduleByTitle[group.title]);
        }
      }
    }
  });

  it('keeps Dashboard and My Day in every business', () => {
    const home = NAVIGATION.find((group) => group.title === 'Home');
    for (const href of ['/dashboard', '/my-day']) {
      const item = home?.items.find((candidate) => candidate.href === href);
      expect(item?.permission, href).toBeUndefined();
      expect(item?.feature, href).toBeUndefined();
    }
  });
});

describe('prerequisites', () => {
  it('switches on what a sub-module needs, and what that needs in turn', () => {
    expect(withPrerequisites(['pipeline'])).toEqual(['contacts', 'opportunities', 'pipeline']);
    expect(withPrerequisites(['orders'])).toEqual(['suppliers', 'orders']);
    expect(withPrerequisites(['hiring'])).toEqual(['staff', 'hiring']);
  });

  it('brings the report library with the books, whose statements live there (ADR-120)', () => {
    expect(withPrerequisites(['books'])).toEqual(['books', 'reports']);
    expect(withoutDependents(['books', 'reports'], 'reports')).toEqual([]);
  });

  it('starts every shop with the report library', () => {
    for (const key of ['restaurant', 'grocery', 'retail']) {
      const type = BUSINESS_TYPES.find((candidate) => candidate.key === key);
      expect(type?.features, key).toContain('reports');
    }
  });

  it('lets a sub-module that needs nothing stand alone, as Documents without Tasks or Projects', () => {
    expect(withPrerequisites(['files'])).toEqual(['files']);
  });

  it('switches off everything that needs a removed sub-module', () => {
    const before = withPrerequisites(['leads', 'pipeline', 'quotes', 'files', 'invoices']);
    expect(withoutDependents(before, 'contacts')).toEqual(['files', 'invoices']);
    expect(withoutDependents(before, 'opportunities')).toEqual(
      expect.not.arrayContaining(['opportunities', 'pipeline']),
    );
    expect(withoutDependents(before, 'opportunities')).toContain('leads');
  });

  it('starts every kind of business with a set that needs nothing more', () => {
    for (const type of BUSINESS_TYPES) {
      expect(withPrerequisites(type.features), type.key).toEqual(
        FEATURE_KEYS.filter((key) => (type.features as readonly string[]).includes(key)),
      );
    }
  });
});

describe('permissions follow their own sub-module', () => {
  it('maps families and the odd single permission', () => {
    expect(featureForPermission('contacts.view')).toBe('contacts');
    expect(featureForPermission('contacts.import')).toBe('imports');
    expect(featureForPermission('organizations.view')).toBe('organizations');
    expect(featureForPermission('revenue.view')).toBe('opportunities');
    expect(featureForPermission('documents.view')).toBe('checklists');
    expect(featureForPermission('purchasing.manage')).toBe('suppliers');
    expect(featureForPermission('quotes.manage')).toBe('quotes');
    expect(featureForPermission('invoices.manage')).toBe('invoices');
    expect(featureForPermission('automations.manage')).toBe('automations');
    expect(featureForPermission('settings.manage')).toBeNull();
  });

  it('withholds importing while contacts stay on', () => {
    expect(permissionAvailable('contacts.view', ['contacts'])).toBe(true);
    expect(permissionAvailable('contacts.import', ['contacts'])).toBe(false);
    expect(permissionAvailable('contacts.import', ['contacts', 'imports'])).toBe(true);
  });

  it('covers every old combined feature with sub-modules that exist', () => {
    for (const [old, keys] of Object.entries(LEGACY_FEATURES)) {
      expect(keys.length, old).toBeGreaterThan(0);
      for (const key of keys) expect(isFeatureKey(key), key).toBe(true);
    }
    expect(isFeatureKey('crm')).toBe(false);
    expect(isFeatureKey('purchasing')).toBe(false);
  });
});
