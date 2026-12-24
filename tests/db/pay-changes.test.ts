import { randomBytes } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.HR_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');

import { employees, employmentContracts, notifications } from '@/db/schema';
import { addDaysToDate, mondayOf, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import {
  createPayChange,
  getEarliestPayChange,
  signPayChange,
} from '@/modules/hiring/pay-change-service';
import { acceptOffer, declineOffer, getOfferByToken } from '@/modules/hiring/public';
import { getEmployee } from '@/modules/hiring/queries';
import { listStaff } from '@/modules/hiring/staff-queries';
import { acceptOfferSchema, createHireSchema, payChangeSchema } from '@/modules/hiring/schemas';
import { createHire, sendContract, withdrawContract } from '@/modules/hiring/service';
import { endEmploymentSchema } from '@/modules/hiring/staff-schemas';
import { endEmployment, linkEmployeeLogin } from '@/modules/hiring/staff-service';
import { listPayslipsForRoster } from '@/modules/payroll/queries';
import { authoriseRosterSchema } from '@/modules/payroll/schemas';
import { authoriseRoster } from '@/modules/payroll/service';
import { listPayRates } from '@/modules/roster/queries';
import { createRosterSchema, publishRosterSchema, saveShiftSchema } from '@/modules/roster/schemas';
import { createRoster, publishRoster, saveShift } from '@/modules/roster/service';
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
import { fillContract, sendFilled } from '../support/contracts';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const META = { ip: '203.0.113.7', userAgent: 'vitest' };

let alphaTenant: string;
let betaTenant: string;
let alphaUsers: string[] = [];
let betaUsers: string[] = [];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let ownerName: string;
let today: string;
/** A Monday at least a week away, so a roster and changes around it are all still ahead. */
let monday: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const sign = (token: string, name: string) =>
  acceptOffer(
    acceptOfferSchema.parse({
      token,
      fullName: `${name} Changes`,
      readContract: true,
      readStatements: true,
    }),
    META,
  );
const tokenOf = (sent: Parameters<typeof handedOver>[0]) =>
  handedOver(sent).split('/offer/')[1] ?? '';

/** Someone hired casually at $35.50 an hour, with a login, already working. */
async function working(first: string) {
  const userId = await addMember(
    alphaTenant,
    mail(`${first}-login`.toLowerCase()),
    `${first} Changes`,
    'member',
  );
  alphaUsers.push(userId);
  const hired = await createHire(
    owner,
    createHireSchema.parse({
      firstName: first,
      lastName: 'Changes',
      email: mail(first.toLowerCase()),
      employmentType: 'casual',
      positionTitle: 'Assistant',
      startDate: '2026-01-05',
      payBasis: 'hourly',
      payRate: '35.50',
    }),
  );
  await sign(tokenOf(await sendFilled(owner, hired.contractId)), first);
  await linkEmployeeLogin(owner, { employeeId: hired.employeeId, userId });
  return { id: hired.employeeId, contractId: hired.contractId, userId };
}

const change = (employeeId: string, values: Record<string, unknown> = {}) =>
  payChangeSchema.parse({
    employeeId,
    changeReason: 'Moving to regular hours',
    employmentType: 'part_time',
    positionTitle: 'Assistant',
    startDate: monday,
    hoursPerWeek: '20',
    payBasis: 'hourly',
    payRate: '40',
    ...values,
  });

const signFor = async (id: string) => {
  await fillContract(owner, id);
  return tokenOf(await signPayChange(owner, { id, fullName: ownerName }, '203.0.113.9'));
};

beforeAll(async () => {
  const alpha = await createWorkspace('Changes Alpha', mail('changes-alpha'));
  const memberId = await addMember(alpha.tenantId, mail('changes-mem'), 'Max Member', 'member');
  const beta = await createWorkspace('Changes Beta', mail('changes-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  alphaUsers = [alpha.ownerId, memberId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
  const [row] = (await adminDb().execute(
    sql`select full_name from users where id = ${alpha.ownerId}`,
  )) as unknown as { full_name: string }[];
  ownerName = row?.full_name ?? '';
  today = zonedToday(owner.tenant.timezone);
  monday = addDaysToDate(mondayOf(today), 14);
}, 120_000);

afterAll(async () => {
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('changing pay conditions', () => {
  it('applies only after both have signed, and only from its date', async () => {
    const ada = await working('Ada');
    const { contractId } = await createPayChange(owner, change(ada.id));
    // Part-time needs its agreed days and times before anyone can sign.
    await expectCode(
      () => signPayChange(owner, { id: contractId, fullName: ownerName }, null),
      'VALIDATION',
    );
    await fillContract(owner, contractId);
    // Unsigned by the business, it cannot be sent.
    await expectCode(() => sendContract(owner, contractId), 'CONFLICT');
    await expectCode(
      () => signPayChange(owner, { id: contractId, fullName: 'Somebody Else' }, null),
      'VALIDATION',
    );
    const token = await signFor(contractId);
    expect((await getEmployee(owner, ada.id))?.contract).toMatchObject({ payRate: '35.50' });
    expect(await getOfferByToken(token)).toMatchObject({
      change: { startDate: monday, signedByName: ownerName },
    });

    await sign(token, 'Ada');
    const after = await getEmployee(owner, ada.id);
    // Signed by both, but its day has not come.
    expect(after?.contract).toMatchObject({ payRate: '35.50', employmentType: 'casual' });
    expect(
      (await listStaff(owner, { view: 'all' })).rows.find((row) => row.id === ada.id),
    ).toMatchObject({
      employmentType: 'casual',
      status: 'active',
    });
    expect((await listPayRates(owner, addDaysToDate(monday, -1)))?.[ada.userId]?.hourly).toBe(
      '35.50',
    );
    expect((await listPayRates(owner, monday))?.[ada.userId]?.hourly).toBe('40.00');

    expect(after?.contracts.find((row) => row.id === contractId)).toMatchObject({
      status: 'accepted',
      supersedesId: ada.contractId,
      changeReason: 'Moving to regular hours',
      createdByName: ownerName,
      employerSignedName: ownerName,
      employerSignedIp: '203.0.113.9',
      acceptedName: 'Ada Changes',
      acceptedIp: META.ip,
    });
    const told = await adminDb()
      .select({ type: notifications.type })
      .from(notifications)
      .where(eq(notifications.userId, owner.userId));
    expect(told.map((row) => row.type)).toContain('pay_change_signed');
  });

  it('starts at once when the date is today', async () => {
    const abe = await working('Abe');
    const { contractId } = await createPayChange(owner, change(abe.id, { startDate: today }));
    await sign(await signFor(contractId), 'Abe');
    expect((await getEmployee(owner, abe.id))?.contract).toMatchObject({
      id: contractId,
      employmentType: 'part_time',
      payRate: '40.00',
    });
  });

  it('refuses a day that has passed, no change at all, and a second open change', async () => {
    const bea = await working('Bea');
    await expectCode(
      () => createPayChange(owner, change(bea.id, { startDate: addDaysToDate(today, -1) })),
      'VALIDATION',
    );
    await expectCode(
      () =>
        createPayChange(
          owner,
          change(bea.id, { employmentType: 'casual', hoursPerWeek: '', payRate: '35.5' }),
        ),
      'VALIDATION',
    );
    await expectCode(
      () =>
        createPayChange(
          owner,
          change(bea.id, { employmentType: 'contractor', contractorAbn: '51824753556' }),
        ),
      'VALIDATION',
    );
    const first = await createPayChange(owner, change(bea.id));
    await expectCode(() => createPayChange(owner, change(bea.id)), 'CONFLICT');
    await withdrawContract(owner, first.contractId);
    await createPayChange(owner, change(bea.id));
  });

  it('leaves the old conditions when declined, and keeps the record', async () => {
    const cal = await working('Cal');
    const { contractId } = await createPayChange(owner, change(cal.id));
    await declineOffer(await signFor(contractId), META);
    const after = await getEmployee(owner, cal.id);
    expect(after?.contract?.payRate).toBe('35.50');
    expect(after?.contracts.find((row) => row.id === contractId)?.status).toBe('declined');
  });

  it('does not bring back someone whose employment ended while it waited', async () => {
    const dee = await working('Dee');
    const { contractId } = await createPayChange(owner, change(dee.id));
    const token = await signFor(contractId);
    await endEmployment(
      owner,
      endEmploymentSchema.parse({ id: dee.id, endedOn: today, cessationType: 'V' }),
    );
    await expect(sign(token, 'Dee')).rejects.toThrow();
    const [row] = await adminDb()
      .select({ status: employees.status })
      .from(employees)
      .where(eq(employees.id, dee.id));
    expect(row?.status).toBe('ended');
  });

  it('is refused to other staff and other businesses', async () => {
    const eli = await working('Eli');
    await expectCode(() => createPayChange(member, change(eli.id)), 'FORBIDDEN');
    await expectCode(() => createPayChange(outsider, change(eli.id)), 'NOT_FOUND');
    const { contractId } = await createPayChange(owner, change(eli.id));
    const input = { id: contractId, fullName: ownerName };
    await expectCode(() => signPayChange(member, input, null), 'FORBIDDEN');
    await expectCode(() => signPayChange(outsider, input, null), 'NOT_FOUND');
    await expectCode(() => signPayChange({ ...owner, isSupport: true }, input, null), 'FORBIDDEN');
    // Someone without staff access gets no date from the database either.
    const [row] = (await withRls(member, (tx) =>
      tx.execute(sql`select app.earliest_pay_change(${eli.id}::uuid) as day`),
    )) as unknown as { day: string | null }[];
    expect(row?.day).toBeNull();
  });
});

describe('what the database refuses, even to the privileged role', () => {
  const set = (id: string, values: Partial<typeof employmentContracts.$inferInsert>) =>
    adminDb().update(employmentContracts).set(values).where(eq(employmentContracts.id, id));

  it('keeps an accepted agreement exactly as signed', async () => {
    const fay = await working('Fay');
    for (const values of [
      { payRate: '99.00' },
      { startDate: '2026-02-02' },
      { status: 'withdrawn' as const },
      { acceptedName: 'Another Name' },
      { deletedAt: new Date() },
    ]) {
      await expect(set(fay.contractId, values)).rejects.toThrow();
    }
  });

  it('keeps the terms once sent, and needs both signatures and a day still ahead', async () => {
    const gus = await working('Gus');
    const { contractId } = await createPayChange(owner, change(gus.id));
    const accepted = { status: 'accepted' as const, acceptedAt: new Date(), acceptedName: 'Gus' };
    await expect(set(contractId, accepted)).rejects.toThrow();
    await expect(
      set(contractId, {
        ...accepted,
        employerSignedAt: new Date(),
        startDate: addDaysToDate(today, -1),
      }),
    ).rejects.toThrow();
    await signFor(contractId);
    await expect(set(contractId, { payRate: '99.00' })).rejects.toThrow();
  });
});

describe('payroll', () => {
  it('pays each day on the conditions in force, then closes that pay cycle to changes', async () => {
    const hal = await working('Hal');
    const wednesday = addDaysToDate(monday, 2);
    const { contractId } = await createPayChange(owner, change(hal.id, { startDate: wednesday }));
    await sign(await signFor(contractId), 'Hal');

    const { id: rosterId } = await createRoster(
      owner,
      createRosterSchema.parse({ startsOn: monday, span: 'week' }),
    );
    for (const date of [monday, wednesday]) {
      await saveShift(
        owner,
        saveShiftSchema.parse({
          rosterId,
          userId: hal.userId,
          date,
          startTime: '09:00',
          endTime: '17:00',
          breaks: [],
        }),
      );
    }
    await publishRoster(owner, publishRosterSchema.parse({ id: rosterId }));
    const result = await authoriseRoster(
      owner,
      authoriseRosterSchema.parse({
        rosterId,
        paymentDate: addDaysToDate(monday, 7),
        superRate: '12',
        employerDetails: 'Changes Pty Ltd',
      }),
    );
    expect(result.toCheck.map((person) => person.name)).toEqual(['Hal Changes']);
    const [slip] = await listPayslipsForRoster(owner, rosterId);
    // 8 hours at $35.50, then 8 at $40.
    expect(slip?.gross).toBe('604.00');

    const nextCycle = addDaysToDate(monday, 7);
    expect(await getEarliestPayChange(owner, hal.id)).toBe(nextCycle);
    const later = { payRate: '45', employmentType: 'part_time' };
    await expectCode(
      () => createPayChange(owner, change(hal.id, { ...later, startDate: wednesday })),
      'VALIDATION',
    );
    await createPayChange(owner, change(hal.id, { ...later, startDate: nextCycle }));
  });
});
