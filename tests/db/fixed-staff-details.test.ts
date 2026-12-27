import { randomBytes } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A throwaway key so the suite does not depend on a developer's .env.local.
process.env.HR_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');

import { employeePayrollDetails, employees, users } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { acceptOffer, getOfferByToken, submitPayrollDetails } from '@/modules/hiring/public';
import { getEmployee } from '@/modules/hiring/queries';
import {
  acceptOfferSchema,
  createHireSchema,
  payrollDetailsSchema,
} from '@/modules/hiring/schemas';
import { createHire, revealPayrollDetails } from '@/modules/hiring/service';
import { getEmployeeStp } from '@/modules/hiring/staff-queries';
import {
  endEmploymentSchema,
  taxFileNumberSchema,
  updateProfileSchema,
} from '@/modules/hiring/staff-schemas';
import {
  endEmployment,
  setTaxFileNumber,
  updateEmployeeProfile,
} from '@/modules/hiring/staff-service';
import { getMyProfile } from '@/modules/profile/queries';
import { updateMyProfileSchema } from '@/modules/profile/schemas';
import { updateMyProfile } from '@/modules/profile/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import {
  addMember,
  contextFor,
  createWorkspace,
  destroyWorkspace,
  handedOver,
} from '../support/workspaces';
import { sendFilled } from '../support/contracts';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const META = { ip: '203.0.113.7', userAgent: 'vitest' };
const TFN = '123456782';
const OTHER_TFN = '876543210';

let alphaTenant: string;
let betaTenant: string;
let alphaUsers: string[] = [];
let betaUsers: string[] = [];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
/** Manages staff but may not see tax details. */
let noTax: TenantContext;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function hired(first: string, overrides: Record<string, unknown> = {}) {
  const created = await createHire(
    owner,
    createHireSchema.parse({
      firstName: first,
      lastName: 'Fixed',
      email: mail(first.toLowerCase()),
      phone: '0400 000 001',
      employmentType: 'casual',
      positionTitle: 'Assistant',
      startDate: '2031-03-03',
      payBasis: 'hourly',
      payRate: '35.50',
      minimumRate: '31.20',
      ...overrides,
    }),
  );
  const accept = async () => {
    const token = handedOver(await sendFilled(owner, created.contractId)).split('/offer/')[1] ?? '';
    await acceptOffer(
      acceptOfferSchema.parse({
        token,
        fullName: `${first} Fixed`,
        readContract: true,
        readStatements: true,
      }),
      META,
    );
    return token;
  };
  const profile = (changes: Record<string, unknown> = {}) =>
    updateProfileSchema.parse({
      id: created.employeeId,
      firstName: first,
      lastName: 'Fixed',
      email: mail(first.toLowerCase()),
      phone: '0400 000 001',
      ...changes,
    });
  return { id: created.employeeId, accept, profile };
}

const tfn = (id: string, taxFileNumber = '123 456 782') =>
  taxFileNumberSchema.parse({ id, taxFileNumber });

beforeAll(async () => {
  const alpha = await createWorkspace('Fixed Alpha', mail('fixed-alpha'));
  const memberId = await addMember(alpha.tenantId, mail('fixed-mem'), 'Max Member', 'member');
  const beta = await createWorkspace('Fixed Beta', mail('fixed-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  alphaUsers = [alpha.ownerId, memberId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
  noTax = {
    ...owner,
    grants: new Map([...owner.grants].filter(([key]) => key !== 'employees.view_sensitive')),
  };
}, 120_000);

afterAll(async () => {
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('name, email and phone after acceptance', () => {
  it('can be corrected until the contract is accepted, then by nobody', async () => {
    const ada = await hired('Ada');
    await updateEmployeeProfile(owner, ada.profile({ phone: '0400 000 009' }));
    await updateEmployeeProfile(owner, ada.profile());
    expect((await getEmployee(owner, ada.id))?.detailsFixed).toBe(false);

    await ada.accept();
    expect((await getEmployee(owner, ada.id))?.detailsFixed).toBe(true);
    for (const change of [
      { firstName: 'Adele' },
      { lastName: 'Changed' },
      { email: mail('ada-new') },
      { phone: '0400 000 002' },
      { phone: '' },
    ]) {
      await expectCode(() => updateEmployeeProfile(owner, ada.profile(change)), 'CONFLICT');
    }
    // Everything else about them can still change.
    await updateEmployeeProfile(
      owner,
      ada.profile({ preferredName: 'Addy', address: '1 Test St' }),
    );
    expect(await getEmployee(owner, ada.id)).toMatchObject({
      firstName: 'Ada',
      email: mail('ada'),
      phone: '0400 000 001',
      preferredName: 'Addy',
    });
  });

  it('is refused by the database too, even for the privileged role', async () => {
    const ben = await hired('Ben');
    await ben.accept();
    for (const change of [{ firstName: 'X' }, { lastName: 'X' }, { email: 'x' }, { phone: null }]) {
      await expect(
        adminDb().update(employees).set(change).where(eq(employees.id, ben.id)),
      ).rejects.toThrow();
      await expect(
        withRls(owner, (tx) => tx.update(employees).set(change).where(eq(employees.id, ben.id))),
      ).rejects.toThrow();
    }
  });

  it('lets a phone that was never recorded be added once', async () => {
    const cal = await hired('Cal', { phone: '' });
    await cal.accept();
    await updateEmployeeProfile(owner, cal.profile({ phone: '0400 000 003' }));
    await expectCode(
      () => updateEmployeeProfile(owner, cal.profile({ phone: '0400 000 004' })),
      'CONFLICT',
    );
  });

  it('stays fixed after they leave, and the same person can be hired again with a new email', async () => {
    const dee = await hired('Dee');
    await dee.accept();
    await endEmployment(
      owner,
      endEmploymentSchema.parse({ id: dee.id, endedOn: '2031-06-30', cessationType: 'V' }),
    );
    await expectCode(
      () => updateEmployeeProfile(owner, dee.profile({ email: mail('dee-new') })),
      'CONFLICT',
    );
    const again = await hired('Dee', { email: mail('dee-new') });
    await again.accept();
    const [before, after] = [await getEmployee(owner, dee.id), await getEmployee(owner, again.id)];
    expect(after).toMatchObject({ email: mail('dee-new'), status: 'active' });
    expect(before).toMatchObject({ email: mail('dee'), status: 'ended' });
    expect(after?.employeeNumber).not.toBe(before?.employeeNumber);
  });

  it('is fixed on their own login as well', async () => {
    const eve = await hired('Eve');
    const eveUser = await addMember(alphaTenant, mail('eve'), 'Eve Fixed', 'member');
    alphaUsers.push(eveUser);
    await adminDb().update(employees).set({ userId: eveUser }).where(eq(employees.id, eve.id));
    const ctx = await contextFor(eveUser, alphaTenant);
    const mine = (fullName: string, phone: string) =>
      updateMyProfile(ctx, updateMyProfileSchema.parse({ fullName, phone }));

    expect((await getMyProfile(ctx)).detailsFixed).toBe(false);
    await eve.accept();
    expect((await getMyProfile(ctx)).detailsFixed).toBe(true);
    await expectCode(() => mine('Someone Else', ''), 'CONFLICT');
    await mine('Eve Fixed', '0400 000 005');
    await expectCode(() => mine('Eve Fixed', '0400 000 006'), 'CONFLICT');
    await expect(
      withRls(ctx, (tx) =>
        tx.update(users).set({ fullName: 'Someone Else' }).where(eq(users.id, eveUser)),
      ),
    ).rejects.toThrow();
    // Someone who is not on staff is not affected.
    expect((await getMyProfile(member)).detailsFixed).toBe(false);
  });
});

describe('the tax file number in Payroll', () => {
  it('checks the number’s check digit', () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect(tfn(id).taxFileNumber).toBe(TFN);
    for (const bad of ['', '123456789', '12345', 'RTXXXX']) {
      expect(taxFileNumberSchema.safeParse({ id, taxFileNumber: bad }).success).toBe(false);
    }
  });

  it('is stored encrypted, audited without the number, and leaves their own form open', async () => {
    const fay = await hired('Fay');
    await expectCode(() => setTaxFileNumber(owner, tfn(fay.id)), 'CONFLICT');
    const token = await fay.accept();
    await setTaxFileNumber(owner, tfn(fay.id));

    const [stored] = (await adminDb().execute(sql`
      select row_to_json(p)::text as row,
        (select string_agg(row_to_json(a)::text, '') from audit_logs a
         where a.entity_id = p.employee_id) as log
      from employee_payroll_details p where employee_id = ${fay.id}`)) as unknown as {
      row: string;
      log: string;
    }[];
    expect(stored?.row).not.toContain(TFN);
    expect(stored?.log).toContain('taxFileNumber');
    expect(stored?.log).not.toContain(TFN);
    expect((await revealPayrollDetails(owner, fay.id)).taxFileNumber).toBe(TFN);
    expect((await getEmployee(owner, fay.id))?.payroll).toMatchObject({
      received: false,
      hasTaxFileNumber: true,
    });
    const stp = await getEmployeeStp(owner, fay.id);
    expect(stp?.status.missing).not.toContain('Tax file number (TFN)');
    expect(stp?.declaredTaxTreatment).toBeNull();

    // They can still send the rest, and leaving the number blank keeps the one on file.
    expect((await getOfferByToken(token))?.payrollWanted).toBe(true);
    const details = payrollDetailsSchema.parse({
      token,
      taxFileNumber: '',
      taxResident: 'yes',
      claimsTaxFreeThreshold: 'yes',
      hasStudyLoan: 'no',
      bankAccountName: 'Fay Fixed',
      bankBsb: '062-000',
      bankAccount: '12345678',
      superFundName: 'Example Super',
    });
    await submitPayrollDetails(details, META);
    await expectCode(() => submitPayrollDetails(details, META), 'CONFLICT');
    expect(await revealPayrollDetails(owner, fay.id)).toMatchObject({
      taxFileNumber: TFN,
      bankAccount: '12345678',
    });
    expect((await getEmployeeStp(owner, fay.id))?.status.taxTreatment).toBe('RTXXXX');

    await setTaxFileNumber(owner, tfn(fay.id, OTHER_TFN));
    expect(await revealPayrollDetails(owner, fay.id)).toMatchObject({
      taxFileNumber: OTHER_TFN,
      bankAccount: '12345678',
    });
  });

  it('is refused without the permission to see tax details, and across businesses', async () => {
    const gus = await hired('Gus');
    await gus.accept();
    await expectCode(() => setTaxFileNumber(noTax, tfn(gus.id)), 'FORBIDDEN');
    await expectCode(() => setTaxFileNumber(member, tfn(gus.id)), 'FORBIDDEN');
    await expectCode(() => setTaxFileNumber(outsider, tfn(gus.id)), 'NOT_FOUND');

    const row = {
      tenantId: alphaTenant,
      employeeId: gus.id,
      taxFileNumberCiphertext: 'v2.not-real',
    };
    for (const ctx of [member, outsider]) {
      await expect(
        withRls(ctx, (tx) => tx.insert(employeePayrollDetails).values(row)),
      ).rejects.toThrow();
    }
    await setTaxFileNumber(owner, tfn(gus.id));
    for (const ctx of [member, outsider]) {
      const changed = await withRls(ctx, (tx) =>
        tx
          .update(employeePayrollDetails)
          .set({ taxFileNumberCiphertext: 'v2.not-real' })
          .where(eq(employeePayrollDetails.employeeId, gus.id))
          .returning({ id: employeePayrollDetails.id }),
      );
      expect(changed).toHaveLength(0);
    }
  });

  it('gives no way to write someone’s bank or declaration answers', async () => {
    const hal = await hired('Hal');
    await hal.accept();
    await expect(
      withRls(owner, (tx) =>
        tx.insert(employeePayrollDetails).values({
          tenantId: alphaTenant,
          employeeId: hal.id,
          taxFileNumberCiphertext: 'v2.not-real',
          bankAccountName: 'Not Hal',
        }),
      ),
    ).rejects.toThrow();
    await setTaxFileNumber(owner, tfn(hal.id));
    await expect(
      withRls(owner, (tx) =>
        tx
          .update(employeePayrollDetails)
          .set({ bankAccountName: 'Not Hal' })
          .where(eq(employeePayrollDetails.employeeId, hal.id)),
      ),
    ).rejects.toThrow();
  });
});
