import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { tenants } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { inviteMemberSchema } from '@/modules/access/schemas';
import { getSeatUsage } from '@/modules/access/seats';
import { inviteMember, setMemberStatus } from '@/modules/access/service';
import { setBusinessSeatLimit } from '@/modules/platform/service';
import {
  getWorkspaceBrand,
  removeLogo,
  setBrandColor,
  setSetupChecklistHidden,
  uploadLogo,
} from '@/modules/settings/branding';
import {
  findFrontDoor,
  frontDoorBrandFor,
  frontDoorTenantId,
  readFrontDoorLogo,
} from '@/modules/settings/public';
import { brandColorSchema } from '@/modules/settings/schemas';
import { getSetupChecklist } from '@/modules/settings/setup';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { readBrandingObject } from '@/server/storage';

import {
  addMember,
  contextFor,
  createAuthUser,
  createWorkspace,
  destroyWorkspace,
} from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const png = (bytes: Uint8Array = PNG, name = 'logo.png') =>
  new File([Buffer.from(bytes)], name, { type: 'image/png' });

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => 'OK',
    (error: unknown) => (error instanceof AppError ? error.code : String(error)),
  );

/** The database's own answer to a write, as the Postgres error code or "OK". */
const dbCode = (promise: Promise<unknown>) =>
  promise.then(
    () => 'OK',
    (error: unknown) => {
      for (let cause = error; cause; cause = (cause as { cause?: unknown }).cause) {
        const pg = (cause as { code?: unknown }).code;
        if (typeof pg === 'string' && /^[0-9A-Z]{5}$/.test(pg)) return pg;
      }
      return String(error);
    },
  );

let alphaTenant: string;
let betaTenant: string;
let alphaSlug: string;
let alphaUsers: string[];
let betaUsers: string[];
let owner: TenantContext;
let member: TenantContext;
let betaOwner: TenantContext;
let memberRoleId: string;
const admin = () => ({ userId: owner.userId, email: owner.email });

async function setStatus(tenantId: string, status: 'active' | 'suspended') {
  await adminDb().update(tenants).set({ status }).where(eq(tenants.id, tenantId));
}

beforeAll(async () => {
  const alpha = await createWorkspace(`Front Door Alpha ${stamp}`, mail('door-alpha-owner'));
  const beta = await createWorkspace(`Front Door Beta ${stamp}`, mail('door-beta-owner'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  const memberId = await addMember(alphaTenant, mail('door-member'), 'Mel Member', 'member');
  alphaUsers = [alpha.ownerId, memberId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  betaOwner = await contextFor(beta.ownerId, betaTenant);
  alphaSlug = owner.tenant.slug;
  const rows = (await adminDb().execute(
    sql`select id from roles where tenant_id = ${alphaTenant} and key = 'member'`,
  )) as unknown as { id: string }[];
  memberRoleId = rows[0]!.id;
});

afterAll(async () => {
  await removeLogo(owner).catch(() => undefined);
  await destroyWorkspace(alphaTenant, alphaUsers);
  await destroyWorkspace(betaTenant, betaUsers);
});

describe('the business’s own sign-in page', () => {
  it('shows an open business’s name, and nothing for a suspended or unknown one', async () => {
    expect((await findFrontDoor(alphaSlug))?.name).toBe(`Front Door Alpha ${stamp}`);
    expect(await frontDoorTenantId(alphaSlug)).toBe(alphaTenant);

    await setStatus(alphaTenant, 'suspended');
    try {
      expect(await findFrontDoor(alphaSlug)).toBeNull();
      expect(await frontDoorTenantId(alphaSlug)).toBeNull();
    } finally {
      await setStatus(alphaTenant, 'active');
    }
    expect(await findFrontDoor(`no-such-business-${stamp}`)).toBeNull();
    expect(await findFrontDoor('../../etc')).toBeNull();
    expect(await findFrontDoor('')).toBeNull();
  });

  it('brands a password email only for the business’s own active people', async () => {
    expect((await frontDoorBrandFor(alphaSlug, owner.userId))?.id).toBe(alphaTenant);
    // Someone from another business, asking at this business's page, gets the plain email.
    expect(await frontDoorBrandFor(alphaSlug, betaOwner.userId)).toBeNull();
  });
});

describe('logo and colour', () => {
  it('an admin uploads a logo, which the sign-in page and the logo route then serve', async () => {
    const { version } = await uploadLogo(owner, png());
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect((await getWorkspaceBrand(owner)).logoVersion).toBe(version);
    expect((await findFrontDoor(alphaSlug))?.logoVersion).toBe(version);
    const served = await readFrontDoorLogo(alphaSlug);
    expect(served?.contentType).toBe('image/png');
    expect(Buffer.from(served!.bytes).equals(PNG)).toBe(true);
  });

  it('replacing the logo removes the old file', async () => {
    const [before] = await adminDb()
      .select({ path: tenants.logoPath })
      .from(tenants)
      .where(eq(tenants.id, alphaTenant));
    await uploadLogo(owner, png());
    expect(await readBrandingObject(before!.path!)).toBeNull();
  });

  it('a closed business’s logo is not served', async () => {
    await setStatus(alphaTenant, 'suspended');
    try {
      expect(await readFrontDoorLogo(alphaSlug)).toBeNull();
    } finally {
      await setStatus(alphaTenant, 'active');
    }
  });

  it('refuses anything that is not a small PNG, JPEG or WebP picture', async () => {
    const svg = new File(
      ['<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'],
      'x.svg',
      {
        type: 'image/svg+xml',
      },
    );
    expect(await code(uploadLogo(owner, svg))).toBe('VALIDATION');
    // A PNG declaring an enormous picture.
    const huge = Buffer.from(PNG);
    huge.writeUInt32BE(50_000, 16);
    expect(await code(uploadLogo(owner, png(huge)))).toBe('VALIDATION');
    const tooBig = new File([Buffer.concat([PNG, Buffer.alloc(1024 * 1024)])], 'big.png');
    expect(await code(uploadLogo(owner, tooBig))).toBe('VALIDATION');
    // A Windows program dressed up as a PNG is caught by the threat scan.
    const disguised = Buffer.concat([PNG, Buffer.from('This program cannot be run in DOS mode')]);
    expect(await code(uploadLogo(owner, png(disguised)))).toBe('VALIDATION');
  });

  it('someone without settings.manage cannot change the logo or colour', async () => {
    expect(await code(uploadLogo(member, png()))).toBe('FORBIDDEN');
    expect(await code(setBrandColor(member, '#1d4ed8'))).toBe('FORBIDDEN');
    // Straight at the database, the row-level policy refuses them too: nothing is written.
    const written = await withRls(member, (tx) =>
      tx
        .update(tenants)
        .set({ primaryColor: '#1d4ed8' })
        .where(eq(tenants.id, alphaTenant))
        .returning({ id: tenants.id }),
    );
    expect(written).toHaveLength(0);
  });

  it('an admin cannot brand another business', async () => {
    const written = await withRls(owner, (tx) =>
      tx
        .update(tenants)
        .set({ primaryColor: '#1d4ed8' })
        .where(eq(tenants.id, betaTenant))
        .returning({ id: tenants.id }),
    );
    expect(written).toHaveLength(0);
  });

  it('a logo path can only name a file in the business’s own folder', async () => {
    const elsewhere = `${betaTenant}/logo-${'a'.repeat(32)}.png`;
    expect(
      await dbCode(
        withRls(owner, (tx) =>
          tx.update(tenants).set({ logoPath: elsewhere }).where(eq(tenants.id, alphaTenant)),
        ),
      ),
    ).toBe('23514');
    expect(
      await dbCode(
        withRls(owner, (tx) =>
          tx
            .update(tenants)
            .set({ logoPath: `${alphaTenant}/../documents/secret.pdf` })
            .where(eq(tenants.id, alphaTenant)),
        ),
      ),
    ).toBe('23514');
  });

  it('only a checked #rrggbb colour is stored', async () => {
    expect(brandColorSchema.parse({ color: '#ABC' }).color).toBe('#aabbcc');
    expect(brandColorSchema.parse({ color: '' }).color).toBeNull();
    expect(brandColorSchema.safeParse({ color: 'red;}body{' }).success).toBe(false);
    expect(
      await dbCode(
        withRls(owner, (tx) =>
          tx
            .update(tenants)
            .set({ primaryColor: 'red;}body{display:none' })
            .where(eq(tenants.id, alphaTenant)),
        ),
      ),
    ).toBe('23514');
    await setBrandColor(owner, '#1d4ed8');
    expect((await getWorkspaceBrand(owner)).color).toBe('#1d4ed8');
  });
});

describe('seats', () => {
  it('a business cannot set its own seat limit', async () => {
    expect(
      await dbCode(
        withRls(owner, (tx) =>
          tx.update(tenants).set({ seatLimit: 500 }).where(eq(tenants.id, alphaTenant)),
        ),
      ),
    ).toBe('42501');
  });

  it('adding a person past the limit is refused, and leaves no login behind', async () => {
    await setBusinessSeatLimit(admin(), { tenantId: alphaTenant, seatLimit: 2 });
    owner = await contextFor(owner.userId, alphaTenant);
    expect(await getSeatUsage(owner)).toEqual({ used: 2, limit: 2 });

    const email = mail('door-over-limit');
    const input = inviteMemberSchema.parse({ fullName: 'Ollie Over', email, roleId: memberRoleId });
    await expect(inviteMember(owner, input)).rejects.toThrow(/all 2 of its seats/);
    const rows = (await adminDb().execute(
      sql`select 1 from auth.users where email = ${email}`,
    )) as unknown as unknown[];
    expect(rows).toHaveLength(0);
  });

  it('a switched-off login frees its seat, and cannot come back while the seats are full', async () => {
    await setMemberStatus(owner, { userId: member.userId, status: 'deactivated' });
    const input = inviteMemberSchema.parse({
      fullName: 'Fran Fill',
      email: mail('door-fill'),
      roleId: memberRoleId,
    });
    const added = await inviteMember(owner, input);
    alphaUsers.push(added.userId);
    expect(await code(setMemberStatus(owner, { userId: member.userId, status: 'active' }))).toBe(
      'CONFLICT',
    );
  });

  it('the database refuses an extra login however it is added, but never a support seat', async () => {
    const outsider = await createAuthUser(mail('door-outsider'), 'Out Sider');
    alphaUsers.push(outsider);
    const insert = (isSupport: boolean) =>
      adminDb().execute(sql`
        insert into tenant_memberships (tenant_id, user_id, role_id, status, is_support)
        values (${alphaTenant}, ${outsider}, ${memberRoleId}, 'active', ${isSupport})`);
    expect(await dbCode(insert(false))).toBe('23514');
    expect(await dbCode(insert(true))).toBe('OK');
    // A support seat cannot be turned into an ordinary one to get round the limit.
    expect(
      await dbCode(
        adminDb().execute(sql`
          update tenant_memberships set is_support = false
          where tenant_id = ${alphaTenant} and user_id = ${outsider}`),
      ),
    ).toBe('23514');
    await adminDb().execute(
      sql`delete from tenant_memberships where tenant_id = ${alphaTenant} and user_id = ${outsider}`,
    );
  });

  it('with no limit, anyone can be added again', async () => {
    await setBusinessSeatLimit(admin(), { tenantId: alphaTenant, seatLimit: null });
    expect(await code(setMemberStatus(owner, { userId: member.userId, status: 'active' }))).toBe(
      'OK',
    );
    expect((await getSeatUsage(owner)).limit).toBeNull();
  });
});

describe('the admin’s setup checklist', () => {
  it('shows admins what is left, worked out from the business’s own data', async () => {
    const steps = await getSetupChecklist(owner);
    expect(steps).not.toBeNull();
    const byKey = Object.fromEntries(steps!.map((step) => [step.key, step.done]));
    expect(byKey.brand).toBe(true);
    expect(byKey.team).toBe(true);
    expect(byKey.contact).toBe(false);
  });

  it('is never shown to someone who cannot change settings', async () => {
    expect(await getSetupChecklist(member)).toBeNull();
  });

  it('stays hidden once an admin hides it, until brought back', async () => {
    await setSetupChecklistHidden(owner, true);
    expect(await getSetupChecklist(owner)).toBeNull();
    await setSetupChecklistHidden(owner, false);
    expect(await getSetupChecklist(owner)).not.toBeNull();
  });
});
