import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contacts, opportunities, organizations, purchaseOrders, suppliers } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { FEATURE_KEYS } from '@/lib/features';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact, linkOrganization } from '@/modules/contacts/service';
import { getContact } from '@/modules/contacts/queries';
import { createHire } from '@/modules/hiring/service';
import type { CreateHireInput } from '@/modules/hiring/schemas';
import { createOrganizationSchema } from '@/modules/organizations/schemas';
import { createOrganization } from '@/modules/organizations/service';
import { setFeaturesSchema } from '@/modules/platform/schemas';
import { createSupplierSchema } from '@/modules/purchasing/schemas';
import { createSupplier, placeOrder } from '@/modules/purchasing/service';
import type { PlaceOrderInput } from '@/modules/purchasing/schemas';
import { hasPermission, type TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let tenantId: string;
let ownerId: string;
let memberId: string;
let otherTenant: string;
let otherOwnerId: string;
let other: TenantContext;
let contactId: string;
let organizationId: string;
let theirOrganizationId: string;

const textArray = (values: readonly string[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;

const setFeatures = (features: readonly string[]) =>
  adminDb().execute(
    sql`update tenants set features = ${textArray(features)} where id = ${tenantId}`,
  );

const ownerNow = () => contextFor(ownerId, tenantId);

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof AppError ? error.code : String(error)),
  );

beforeAll(async () => {
  const workspace = await createWorkspace('Modules Co', mail('modules-owner'));
  tenantId = workspace.tenantId;
  ownerId = workspace.ownerId;
  memberId = await addMember(tenantId, mail('modules-member'), 'Morgan Member', 'member');
  const owner = await ownerNow();
  contactId = (await createContact(owner, createContactSchema.parse({ firstName: 'Ada' }))).id;
  organizationId = (
    await createOrganization(owner, createOrganizationSchema.parse({ name: `Org ${stamp}` }))
  ).id;
  await linkOrganization(owner, { contactId, organizationId, relationship: 'Works at' });

  const second = await createWorkspace('Other Modules Co', mail('modules-other'));
  otherTenant = second.tenantId;
  otherOwnerId = second.ownerId;
  other = await contextFor(otherOwnerId, otherTenant);
  theirOrganizationId = (
    await createOrganization(other, createOrganizationSchema.parse({ name: `Theirs ${stamp}` }))
  ).id;
}, 120_000);

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, [ownerId, memberId]);
  if (otherTenant) await destroyWorkspace(otherTenant, [otherOwnerId]);
}, 60_000);

describe('sub-modules switched on one at a time (ADR-118)', () => {
  it('a business with Contacts but not Organizations keeps its contacts and hides the organizations', async () => {
    await setFeatures(['contacts']);
    try {
      const owner = await ownerNow();
      expect(hasPermission(owner, 'contacts.view')).toBe(true);
      expect(hasPermission(owner, 'organizations.view')).toBe(false);
      const seen = await withRls(owner, async (tx) => ({
        contacts: (await tx.select({ id: contacts.id }).from(contacts)).length,
        organizations: (await tx.select({ id: organizations.id }).from(organizations)).length,
        opportunities: (await tx.select({ id: opportunities.id }).from(opportunities)).length,
      }));
      expect(seen).toEqual({ contacts: 1, organizations: 0, opportunities: 0 });
      // The contact page still opens; it just has no organizations to show.
      const contact = await getContact(owner, contactId);
      expect(contact.organizations).toEqual([]);
    } finally {
      await setFeatures(FEATURE_KEYS);
    }
  });

  it('another business is not touched, and never sees this one’s organizations', async () => {
    await setFeatures(['contacts']);
    try {
      const theirs = await withRls(other, (tx) =>
        tx.select({ id: organizations.id }).from(organizations),
      );
      expect(theirs.map((row) => row.id)).toEqual([theirOrganizationId]);
      expect(theirs.map((row) => row.id)).not.toContain(organizationId);
    } finally {
      await setFeatures(FEATURE_KEYS);
    }
  });

  it('a member still sees only their own contacts with Contacts on', async () => {
    const member = await contextFor(memberId, tenantId);
    expect(await code(getContact(member, contactId))).toBe('NOT_FOUND');
  });

  it('withholds importing while contacts stay on, in the context and the database', async () => {
    await setFeatures(FEATURE_KEYS.filter((key) => key !== 'imports'));
    try {
      const owner = await ownerNow();
      expect(hasPermission(owner, 'contacts.view')).toBe(true);
      expect(hasPermission(owner, 'contacts.import')).toBe(false);
      const [row] = (await withRls(owner, (tx) =>
        tx.execute(sql`select app.has_permission(${tenantId}, 'contacts.view') as view,
                              app.has_permission(${tenantId}, 'contacts.import') as import`),
      )) as unknown as { view: boolean; import: boolean }[];
      expect(row).toEqual({ view: true, import: false });
    } finally {
      await setFeatures(FEATURE_KEYS);
    }
  });

  it('Suppliers without Orders: suppliers stay, orders cannot be placed or read', async () => {
    const owner = await ownerNow();
    await createSupplier(owner, createSupplierSchema.parse({ name: `Supplier ${stamp}` }));
    await setFeatures(FEATURE_KEYS.filter((key) => key !== 'orders'));
    try {
      const switched = await ownerNow();
      expect(hasPermission(switched, 'purchasing.manage')).toBe(true);
      expect(await code(placeOrder(switched, {} as PlaceOrderInput))).toBe('FORBIDDEN');
      const seen = await withRls(switched, async (tx) => ({
        suppliers: (await tx.select({ id: suppliers.id }).from(suppliers)).length,
        orders: (await tx.select({ id: purchaseOrders.id }).from(purchaseOrders)).length,
      }));
      expect(seen).toEqual({ suppliers: 1, orders: 0 });
    } finally {
      await setFeatures(FEATURE_KEYS);
    }
  });

  it('Staff brings hiring with it, and without Staff there is neither (ADR-136)', async () => {
    await setFeatures(FEATURE_KEYS.filter((key) => key !== 'staff'));
    try {
      const switched = await ownerNow();
      expect(hasPermission(switched, 'employees.manage')).toBe(false);
      expect(await code(createHire(switched, {} as CreateHireInput))).toBe('FORBIDDEN');
    } finally {
      await setFeatures(FEATURE_KEYS);
    }
  });

  it('Automations has its own switch now', async () => {
    await setFeatures(FEATURE_KEYS.filter((key) => key !== 'automations'));
    try {
      const switched = await ownerNow();
      expect(hasPermission(switched, 'automations.manage')).toBe(false);
      const [row] = (await withRls(switched, (tx) =>
        tx.execute(sql`select count(*)::int as n from automations`),
      )) as unknown as { n: number }[];
      expect(row?.n).toBe(0);
    } finally {
      await setFeatures(FEATURE_KEYS);
    }
  });

  it('the console never saves a sub-module without what it needs', () => {
    const parsed = setFeaturesSchema.parse({ tenantId, features: ['pipeline', 'files'] });
    expect(parsed.features).toEqual(['contacts', 'opportunities', 'pipeline', 'files']);
  });

  it('the reminder sweeps follow Leads and Checklists, not the old combined feature', async () => {
    const rows = (await adminDb().execute(sql`
      select pg_get_functiondef('app.sweep_lead_alerts(uuid)'::regprocedure) as leads,
             pg_get_functiondef('app.sweep_document_alerts(uuid)'::regprocedure) as documents`)) as unknown as {
      leads: string;
      documents: string;
    }[];
    expect(rows[0]?.leads).toContain(`'leads' = any(t.features)`);
    expect(rows[0]?.documents).toContain(`'checklists' = any(t.features)`);
    expect(rows[0]?.leads).not.toContain(`'crm' = any`);
  });
});
