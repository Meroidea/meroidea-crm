import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { auditLogs, contacts, employees, tenants, userBirthDates } from '@/db/schema';
import { addYears } from '../support/dates';
import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { declareDateOfBirth } from '@/modules/age/service';
import { linkEmployeeLogin } from '@/modules/hiring/staff-service';
import { getMyProfile } from '@/modules/profile/queries';
import {
  clearBirthDate,
  listPeopleTooYoung,
  setBusinessMinimumAge,
  startSupportAccess,
} from '@/modules/platform/service';
import {
  closedToBackgroundWork,
  loadTenantContext,
  workspaceClosedReason,
  type TenantContext,
} from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import type { PlatformAdmin } from '@/server/platform';

import {
  addMember,
  contextFor,
  createAuthUser,
  createWorkspace,
  destroyWorkspace,
  setBirthDate,
} from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const today = zonedToday('Australia/Sydney');
/** Someone whose birthday is today, turning this age. */
const turning = (years: number) => addYears(today, -years);
const dayAfter = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

let cafe: string;
let shop: string;
let cafeOwner: string;
let shopOwner: string;
let platformUser: string;
let member: string;
let admin: PlatformAdmin;

const reasonFor = async (userId: string, tenantId = cafe) =>
  workspaceClosedReason(await contextFor(userId, tenantId));

const visibleContacts = (ctx: TenantContext) =>
  withRls(ctx, (tx) => tx.select({ id: contacts.id }).from(contacts));

async function forgetBirthDate(userId: string) {
  await adminDb().delete(userBirthDates).where(eq(userBirthDates.userId, userId));
}

beforeAll(async () => {
  ({ tenantId: cafe, ownerId: cafeOwner } = await createWorkspace('Age Cafe', mail('age-cafe')));
  ({ tenantId: shop, ownerId: shopOwner } = await createWorkspace('Age Shop', mail('age-shop')));
  member = await addMember(cafe, mail('age-member'), 'Mia Member', 'manager');
  platformUser = await createAuthUser(mail('age-platform'), 'Pat Platform', null);
  admin = { userId: platformUser, email: mail('age-platform') };
  await adminDb().execute(sql`
    insert into contacts (tenant_id, first_name, last_name, owner_user_id)
    values (${cafe}, 'Casey', 'Customer', ${member})`);
});

afterAll(async () => {
  await adminDb().execute(sql`delete from employees where tenant_id = ${cafe}`);
  await destroyWorkspace(cafe, [cafeOwner, member, platformUser]);
  await destroyWorkspace(shop, [shopOwner]);
});

describe('who is old enough', () => {
  it('lets someone in on their 16th birthday and not the day before', async () => {
    await setBirthDate(member, dayAfter(turning(16)));
    expect(await reasonFor(member)).toBe('under_age');
    await setBirthDate(member, turning(16));
    expect(await reasonFor(member)).toBeNull();
  });

  it('holds someone whose date of birth is not known, without stopping background work', async () => {
    await forgetBirthDate(member);
    const ctx = await contextFor(member, cafe);
    expect(workspaceClosedReason(ctx)).toBe('date_of_birth_needed');
    expect(closedToBackgroundWork(ctx)).toBe(false);
  });

  it('never opens a suspended business, whatever the age', async () => {
    await setBirthDate(member, turning(30));
    await adminDb().update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, cafe));
    expect(await reasonFor(member)).toBe('suspended');
    await adminDb().update(tenants).set({ status: 'active' }).where(eq(tenants.id, cafe));
  });
});

describe('the database refuses someone too young by itself', () => {
  it('shows them no records and lets them write none, with a session that was open before', async () => {
    await setBirthDate(member, turning(30));
    // The context a browser tab would still be holding from when they were allowed in.
    const ctx = await contextFor(member, cafe);
    expect(await visibleContacts(ctx)).toHaveLength(1);

    await setBirthDate(member, turning(15));
    expect(await visibleContacts(ctx)).toHaveLength(0);
    await expect(
      withRls(ctx, (tx) =>
        tx.insert(contacts).values({ tenantId: cafe, firstName: 'Not', lastName: 'Allowed' }),
      ),
    ).rejects.toThrow();
    expect(closedToBackgroundWork(await contextFor(member, cafe))).toBe(true);
    await setBirthDate(member, turning(30));
  });
});

describe('giving a date of birth', () => {
  it('keeps the first one given, so a second try cannot get in', async () => {
    await forgetBirthDate(member);
    const ctx = await contextFor(member, cafe);
    expect(await declareDateOfBirth(ctx, turning(15))).toBe('under_age');
    expect(await declareDateOfBirth(ctx, turning(30))).toBe('under_age');
    expect(await reasonFor(member)).toBe('under_age');
  });

  it('records that it was given in the audit log, never the date', async () => {
    const entries = await adminDb()
      .select({ context: auditLogs.context })
      .from(auditLogs)
      .where(eq(auditLogs.entityId, member));
    expect(entries).toContainEqual({ context: { dateOfBirthGiven: true, oldEnough: false } });
    expect(JSON.stringify(entries)).not.toContain(turning(15));
  });

  it('cannot be changed or removed directly, or given for a business they are not in', async () => {
    const ctx = await contextFor(member, cafe);
    await expect(
      withRls(ctx, (tx) =>
        tx.execute(sql`update user_birth_dates set date_of_birth = '1980-01-01'`),
      ),
    ).rejects.toThrow();
    await expect(
      withRls(ctx, (tx) => tx.execute(sql`delete from user_birth_dates`)),
    ).rejects.toThrow();
    await expect(
      withRls(ctx, (tx) =>
        tx.execute(sql`insert into user_birth_dates values (${platformUser}, '1980-01-01')`),
      ),
    ).rejects.toThrow();
    await expect(declareDateOfBirth({ ...ctx, tenantId: shop }, turning(30))).rejects.toThrow();
  });

  it('is read by that person and nobody else, admins included', async () => {
    await setBirthDate(member, '1990-05-17');
    expect((await getMyProfile(await contextFor(member, cafe))).dateOfBirth).toBe('1990-05-17');
    const seen = await withRls(await contextFor(cafeOwner, cafe), (tx) =>
      tx.select({ userId: userBirthDates.userId }).from(userBirthDates),
    );
    expect(seen).toEqual([{ userId: cafeOwner }]);
    // Asking the age function about somebody else is refused too.
    await expect(
      withRls(await contextFor(cafeOwner, cafe), (tx) =>
        tx.execute(sql`select app.user_age_status(${cafe}, ${member})`),
      ),
    ).rejects.toThrow();
  });
});

describe('the staff record', () => {
  let employeeId: string;

  beforeAll(async () => {
    const [row] = await adminDb()
      .insert(employees)
      .values({
        tenantId: cafe,
        firstName: 'Mia',
        lastName: 'Member',
        email: mail('age-member'),
        dateOfBirth: turning(15),
        userId: member,
      })
      .returning({ id: employees.id });
    if (!row) throw new Error('no employee');
    employeeId = row.id;
  });

  it('closes the login when it says they are too young, even if they said otherwise', async () => {
    await setBirthDate(member, turning(30));
    expect(await reasonFor(member)).toBe('under_age');
    const refused = await listPeopleTooYoung(admin, cafe);
    expect(refused).toEqual([
      expect.objectContaining({ userId: member, canAskAgain: false, staffRecord: true }),
    ]);
  });

  it('is not linked to a login while it says so', async () => {
    await adminDb().update(employees).set({ userId: null }).where(eq(employees.id, employeeId));
    await expect(
      linkEmployeeLogin(await contextFor(cafeOwner, cafe), { employeeId, userId: member }),
    ).rejects.toMatchObject({ code: 'CONFLICT' } satisfies Partial<AppError>);
  });

  it('answers the question for someone not asked yet', async () => {
    await forgetBirthDate(member);
    await adminDb()
      .update(employees)
      .set({ userId: member, dateOfBirth: turning(20) })
      .where(eq(employees.id, employeeId));
    expect(await reasonFor(member)).toBeNull();
    await adminDb().update(employees).set({ userId: null }).where(eq(employees.id, employeeId));
  });
});

describe('the platform owner sets it', () => {
  it('applies to one business at once and leaves the others alone', async () => {
    await setBirthDate(member, turning(17));
    await setBirthDate(shopOwner, turning(17));
    expect(await reasonFor(member)).toBeNull();

    const result = await setBusinessMinimumAge(admin, { tenantId: cafe, minimumUserAge: 18 });
    expect(result.tooYoung).toBe(1);
    expect(await reasonFor(member)).toBe('under_age');
    expect(await reasonFor(shopOwner, shop)).toBeNull();
    await setBusinessMinimumAge(admin, { tenantId: cafe, minimumUserAge: 16 });
    expect(await reasonFor(member)).toBeNull();
  });

  it('can never be set under 16, or changed by the business itself', async () => {
    await expect(
      adminDb().update(tenants).set({ minimumUserAge: 15 }).where(eq(tenants.id, cafe)),
    ).rejects.toThrow();
    await expect(
      withRls(await contextFor(cafeOwner, cafe), (tx) =>
        tx.update(tenants).set({ minimumUserAge: 17 }).where(eq(tenants.id, cafe)),
      ),
    ).rejects.toThrow();
  });

  it('asks someone again only in a business they belong to', async () => {
    await setBirthDate(member, turning(12));
    await expect(clearBirthDate(admin, { tenantId: shop, userId: member })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await clearBirthDate(admin, { tenantId: cafe, userId: member });
    expect(await reasonFor(member)).toBe('date_of_birth_needed');
  });

  it('is not asked for an age on a support seat', async () => {
    await startSupportAccess(admin, cafe);
    const ctx = await loadTenantContext({ sub: platformUser, role: 'authenticated' }, cafe);
    expect(ctx?.isSupport).toBe(true);
    expect(ctx && workspaceClosedReason(ctx)).toBeNull();
    expect(ctx && (await visibleContacts(ctx))).toHaveLength(1);
  });
});
