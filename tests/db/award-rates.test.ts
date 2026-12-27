import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { awardData, employeeAwardRates, notifications } from '@/db/schema';
import { addDaysToDate, mondayOf, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { runDailyAwardRates } from '@/modules/hiring/award-daily';
import {
  confirmAwardLevel,
  getAwardLevelChoice,
  getMyPayRates,
  listPayGaps,
  refreshAwardRates,
} from '@/modules/hiring/award-level-service';
import { awardRunStatus } from '@/modules/hiring/award-run-status';
import { acceptOffer } from '@/modules/hiring/public';
import { getEmployee } from '@/modules/hiring/queries';
import { acceptOfferSchema, createHireSchema } from '@/modules/hiring/schemas';
import { createHire } from '@/modules/hiring/service';
import { linkEmployeeLogin } from '@/modules/hiring/staff-service';
import { listPayslipsForRoster } from '@/modules/payroll/queries';
import { authoriseRosterSchema } from '@/modules/payroll/schemas';
import { authoriseRoster } from '@/modules/payroll/service';
import { listPayRates } from '@/modules/roster/queries';
import { createRosterSchema, publishRosterSchema, saveShiftSchema } from '@/modules/roster/schemas';
import { createRoster, publishRoster, saveShift } from '@/modules/roster/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { serverEnv } from '@/server/env';
import { getAwardRates, searchAwards } from '@/server/fair-work';

import { sendFilled } from '../support/contracts';
import {
  addMember,
  contextFor,
  createWorkspace,
  destroyWorkspace,
  handedOver,
} from '../support/workspaces';

/* A made-up award, so no real one's saved copy is touched and no real rate is relied on. */
const AWARD = 'MA999901';
const NAME = 'Sample Testing Award';
const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

type Row = Record<string, unknown>;
let up = true;
let rates: Row[] = [];
let allowances: Row[] = [];
let modified = '2026-01-01T00:00:00+00:00';
let asked: string[] = [];
/** Pages the penalties list has, and what the service answers instead of a given request. */
let penaltyPages = 1;
let refuse: (list: string | undefined, page: string | null) => Response | null = () => null;

const rate = (id: number, classification: string, kind: string, amount: number, from: string) => ({
  classification_fixed_id: id,
  base_pay_rate_id: `T${id}-${amount}`,
  classification,
  employee_rate_type_code: kind,
  base_rate: amount,
  base_rate_type: 'Hourly',
  operative_from: from,
  operative_to: null,
});

const realFetch = globalThis.fetch;
vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== 'api.fwc.gov.au') return realFetch(input, init);
  asked.push(`${url.pathname}?${url.searchParams.get('page')}`);
  if (!up) return Promise.resolve(new Response('down', { status: 503 }));
  const kind = url.pathname.split('/')[5];
  const refused = refuse(kind, url.searchParams.get('page'));
  if (refused) return Promise.resolve(refused);
  const results: Row[] = !url.pathname.includes(AWARD)
    ? [{ code: AWARD, name: NAME, award_operative_to: null, last_modified_datetime: modified }]
    : kind === 'pay-rates'
      ? rates
      : kind === 'wage-allowances'
        ? allowances
        : [];
  return Promise.resolve(
    Response.json({
      _meta: { page_count: kind === 'penalties' ? penaltyPages : 1, has_more_results: false },
      results,
    }),
  );
});

let tenant: string;
let otherTenant: string;
let people: string[] = [];
let others: string[] = [];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let today: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const daily = () =>
  runDailyAwardRates({ copyMs: 20_000, deadlineMs: 40_000, tenantId: tenant, waits: [10, 10] });
/** Makes our copy look a week old, as if the service had not been reached since. */
const ageCopy = () =>
  adminDb()
    .update(awardData)
    .set({ checkedAt: sql`now() - interval '7 days'` })
    .where(eq(awardData.awardCode, AWARD));

async function working(first: string, terms: Record<string, unknown> = {}) {
  const userId = await addMember(
    tenant,
    mail(`${first}-login`.toLowerCase()),
    `${first} Rates`,
    'member',
  );
  people.push(userId);
  const hired = await createHire(
    owner,
    createHireSchema.parse({
      firstName: first,
      lastName: 'Rates',
      email: mail(first.toLowerCase()),
      employmentType: 'full_time',
      positionTitle: 'Assistant',
      startDate: '2026-01-05',
      hoursPerWeek: '38',
      payBasis: 'hourly',
      payRate: '30',
      awardCode: AWARD,
      awardName: NAME,
      classification: 'Adult: Level 1',
      classificationRef: '901',
      ...terms,
    }),
  );
  const token = handedOver(await sendFilled(owner, hired.contractId)).split('/offer/')[1] ?? '';
  await acceptOffer(
    acceptOfferSchema.parse({
      token,
      fullName: `${first} Rates`,
      readContract: true,
      readStatements: true,
    }),
    { ip: null, userAgent: null },
  );
  await linkEmployeeLogin(owner, { employeeId: hired.employeeId, userId });
  return { id: hired.employeeId, userId, contractId: hired.contractId };
}

beforeAll(async () => {
  // The service itself is stubbed above; this only says it is connected.
  (serverEnv() as { FWC_API_KEY?: string }).FWC_API_KEY = 'test-key';
  const alpha = await createWorkspace('Rates Alpha', mail('rates-alpha'));
  const beta = await createWorkspace('Rates Beta', mail('rates-beta'));
  tenant = alpha.tenantId;
  otherTenant = beta.tenantId;
  await adminDb().execute(sql`update tenants set default_country = 'AU' where id = ${tenant}`);
  const memberId = await addMember(tenant, mail('rates-mem'), 'Max Member', 'member');
  people = [alpha.ownerId, memberId];
  others = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, tenant);
  member = await contextFor(memberId, tenant);
  outsider = await contextFor(beta.ownerId, otherTenant);
  today = zonedToday(owner.tenant.timezone);
  rates = [
    rate(901, 'Level 1', 'AD', 30, '2026-01-01'),
    rate(902, 'Level 2', 'AD', 33, '2026-01-01'),
    rate(917, 'Level 1 — 17 years of age', 'JN', 18, '2026-01-01'),
    rate(918, 'Level 1 — 18 years of age', 'JN', 21, '2026-01-01'),
  ];
  allowances = [
    { allowance: 'Meal allowance', allowance_amount: 17, operative_from: '2026-01-01' },
  ];
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  if (tenant) await destroyWorkspace(tenant, people);
  if (otherTenant) await destroyWorkspace(otherTenant, others);
  // The list of awards was replaced by the made-up one, so it goes as well and is read again.
  await adminDb().execute(sql`delete from award_data where award_code in (${AWARD}, '')`);
}, 60_000);

describe('when the pay database refuses (ADR-142)', () => {
  const console = { userId: '00000000-0000-0000-0000-000000000000', email: mail('platform') };
  const penaltiesAsked = () => asked.filter((path) => path.includes('/penalties'));
  const refusal = (headers: Record<string, string> = {}) =>
    Response.json(
      { statusCode: 403, message: 'Out of calls for test-key.' },
      { status: 403, headers },
    );
  const start = async () => {
    await adminDb().execute(sql`delete from award_data where award_code in (${AWARD}, '')`);
    asked = [];
    penaltyPages = 6;
  };
  afterEach(() => {
    refuse = () => null;
    penaltyPages = 1;
  });

  it('tries again after a refusal and finishes', async () => {
    await start();
    let left = 1;
    refuse = (list, number) =>
      list === 'penalties' && number === '3' && left-- > 0 ? refusal() : null;
    const run = await daily();
    expect(run.copies).toMatchObject({ copied: 1, failed: [], reason: null });
    expect(await awardRunStatus(console)).toMatchObject({ state: 'ok', held: 1, listed: 1 });
  });

  it('keeps the pages it read, says why it stopped, and carries on from there', async () => {
    await start();
    refuse = (list, number) => (list === 'penalties' && number === '5' ? refusal() : null);
    const run = await daily();
    expect(run.copies).toMatchObject({ copied: 0, failed: [AWARD] });
    // Our key is never kept or shown, even when the service repeats it.
    expect(await awardRunStatus(console)).toMatchObject({
      state: 'failed',
      failed: [AWARD],
      reason: '403: Out of calls for .',
      held: 0,
    });

    refuse = () => null;
    asked = [];
    expect((await daily()).copies).toMatchObject({ copied: 1, failed: [] });
    // Pages 1 to 4 were kept; 5 was refused and 6 never reached.
    expect(penaltiesAsked().map((path) => path.split('?')[1])).toEqual(['5', '6']);
    const left = await adminDb()
      .select({ kind: awardData.kind })
      .from(awardData)
      .where(and(eq(awardData.awardCode, AWARD), eq(awardData.kind, 'part_copy')));
    expect(left).toEqual([]);
  });

  it('starts an award again when it changed between two runs', async () => {
    await start();
    const before = modified;
    refuse = (list, number) => (list === 'penalties' && number === '5' ? refusal() : null);
    await daily();
    refuse = () => null;
    asked = [];
    modified = '2026-01-15T00:00:00+00:00';
    const run = await daily().finally(() => (modified = before));
    expect(run.copies?.copied).toBe(1);
    expect(penaltiesAsked()).toHaveLength(6);
  });

  it('stays away when told to for longer than the run can wait', async () => {
    await start();
    refuse = (list) => (list === 'pay-rates' ? refusal({ 'retry-after': '3600' }) : null);
    expect((await daily()).copies?.failed).toEqual([AWARD]);
    // The people's own lookup may ask once more; the copy itself does not try again.
    expect(asked.filter((path) => path.includes('/pay-rates')).length).toBeLessThanOrEqual(2);
  });

  it('reports the list of awards being refused, and a run that never happened', async () => {
    await start();
    expect(await awardRunStatus(console)).toMatchObject({ state: 'overdue', ranAt: null });
    refuse = (list) => (list === undefined ? refusal() : null);
    expect((await daily()).copies).toBeNull();
    expect((await awardRunStatus(console))?.state).toBe('failed');
  });

  it('never lets a signed-in person read or write the saved run', async () => {
    await expect(withRls(owner, (tx) => tx.select().from(awardData))).rejects.toThrow();
  });
});

describe('our copy of the pay database (ADR-140)', () => {
  it('answers from the copy when the service is down, however old the copy is', async () => {
    await adminDb().execute(sql`delete from award_data where award_code = ''`);
    expect((await searchAwards('sample test'))[0]?.code).toBe(AWARD);
    expect((await getAwardRates(AWARD, '901', 'full_time'))?.minimumHourly).toBe('30.00');

    asked = [];
    await getAwardRates(AWARD, '901', 'full_time');
    expect(asked).toEqual([]);

    await ageCopy();
    up = false;
    const read = await getAwardRates(AWARD, '901', 'full_time').finally(() => (up = true));
    expect(asked.length).toBeGreaterThan(0);
    expect(read?.minimumHourly).toBe('30.00');
    expect(read?.allowances[0]?.amount).toBe('17.00');
    // It says how old the rates are rather than passing them off as today's.
    expect(read!.fetchedOn < new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it('cannot be read or written by anyone signed in', async () => {
    await expect(withRls(owner, (tx) => tx.select().from(awardData))).rejects.toThrow();
    await expect(
      withRls(owner, (tx) =>
        tx
          .insert(awardData)
          .values({ awardCode: AWARD, kind: 'pay_rates', itemKey: 'x', rows: [] }),
      ),
    ).rejects.toThrow();
  });
});

describe('keeping everyone’s rates current', () => {
  it('lifts pay to a raised award minimum, tells them, and keeps the old rate for old periods', async () => {
    const ann = await working('Ann');
    const bob = await working('Bob', { payRate: '40' });
    expect((await daily()).changed).toBe(0);

    const monday = mondayOf(today);
    rates = [
      ...rates.filter((row) => row.classification_fixed_id !== 901),
      { ...rate(901, 'Level 1', 'AD', 30, '2026-01-01'), operative_to: addDaysToDate(today, -1) },
      rate(901, 'Level 1', 'AD', 31.5, today),
    ];
    modified = '2026-02-01T00:00:00+00:00';
    const run = await daily();
    expect(run).toMatchObject({ changed: 2, failed: 0, notReached: 0 });

    const profile = await getEmployee(owner, ann.id);
    expect(profile?.ratesNow).toMatchObject({ payRate: '31.50', raised: true });
    // The signed contract itself never changes.
    expect(profile?.contract?.payRate).toBe('30.00');
    // Someone paid above the award keeps their agreed rate, with the new award rates beside it.
    expect((await getEmployee(owner, bob.id))?.ratesNow).toMatchObject({
      payRate: '40.00',
      raised: false,
      schedule: { minimumHourly: '31.50' },
    });
    expect((await listPayRates(owner, today))?.[ann.userId]?.hourly).toBe('31.50');
    expect((await listPayRates(owner, addDaysToDate(today, -1)))?.[ann.userId]?.hourly).toBe(
      '30.00',
    );

    const annCtx = await contextFor(ann.userId, tenant);
    expect(await getMyPayRates(annCtx)).toMatchObject({
      payRate: '31.50',
      agreedRate: '30.00',
      raised: true,
      schedule: { allowances: [{ name: 'Meal allowance', amount: '17.00' }] },
    });
    const told = async (userId: string) =>
      (
        await adminDb()
          .select({ type: notifications.type })
          .from(notifications)
          .where(and(eq(notifications.tenantId, tenant), eq(notifications.userId, userId)))
      ).map((row) => row.type);
    expect(await told(ann.userId)).toContain('my_pay_rates_changed');
    expect(
      (await told(owner.userId)).filter((type) => type === 'award_rates_changed'),
    ).toHaveLength(1);

    // The same rates again change nothing.
    expect((await daily()).changed).toBe(0);

    // And payroll for the next whole period pays the new rate.
    const starts = addDaysToDate(monday, 7);
    const { id: rosterId } = await createRoster(
      owner,
      createRosterSchema.parse({ startsOn: starts, span: 'week' }),
    );
    await saveShift(
      owner,
      saveShiftSchema.parse({
        rosterId,
        userId: ann.userId,
        date: addDaysToDate(starts, 1),
        startTime: '09:00',
        endTime: '13:00',
        breaks: [],
      }),
    );
    await publishRoster(owner, publishRosterSchema.parse({ id: rosterId }));
    await authoriseRoster(
      owner,
      authoriseRosterSchema.parse({
        rosterId,
        paymentDate: addDaysToDate(starts, 7),
        superRate: '12',
        employerDetails: 'Rates Pty Ltd',
      }),
    );
    const [slip] = await listPayslipsForRoster(owner, rosterId);
    expect(slip?.gross).toBe('126.00');
  });

  it('moves a junior up on their birthday', async () => {
    const birthday = addDaysToDate(today, -3);
    const kim = await working('Kim', {
      dateOfBirth: `${Number(birthday.slice(0, 4)) - 18}${birthday.slice(4)}`,
      payRate: '18',
      classification: 'Junior: Level 1 — 17 years of age',
      classificationRef: '917',
    });
    await daily();
    const now = (await getEmployee(owner, kim.id))?.ratesNow;
    expect(now).toMatchObject({ payRate: '21.00', classificationRef: '918', raised: true });
    expect(now?.history[0]).toMatchObject({ reason: 'birthday', effectiveFrom: birthday });
    expect((await listPayRates(owner, addDaysToDate(birthday, -1)))?.[kim.userId]?.hourly).toBe(
      '18.00',
    );
  });

  it('starts a confirmed adult rate on the birthday when two levels could follow', async () => {
    const birthday = addDaysToDate(today, -4);
    rates.push(rate(920, 'Level 9 — 20 years of age', 'JN', 25, '2026-01-01'));
    rates.push(rate(991, 'Level 9', 'AD', 34, '2026-01-01'));
    rates.push(rate(992, 'Level 9', 'AD', 36, '2026-01-01'));
    modified = '2026-03-01T00:00:00+00:00';
    const pat = await working('Pat', {
      dateOfBirth: `${Number(birthday.slice(0, 4)) - 21}${birthday.slice(4)}`,
      payRate: '25',
      classification: 'Junior: Level 9 — 20 years of age',
      classificationRef: '920',
    });
    expect((await daily()).needLevel).toBe(1);
    const chosen = { employeeId: pat.id, awardCode: AWARD, classificationRef: '992' };
    expect((await confirmAwardLevel(owner, chosen)).effectiveFrom).toBe(birthday);
    expect((await listPayRates(owner, addDaysToDate(birthday, -1)))?.[pat.userId]?.hourly).toBe(
      '25.00',
    );
    // Settled now, so choosing again needs a new agreement.
    await expectCode(() => confirmAwardLevel(owner, chosen), 'CONFLICT');
  });

  it('asks for a level that was never recorded, suggests one, and uses it once confirmed', async () => {
    const lee = await working('Lee', {
      payRate: '25',
      classification: 'Level 2',
      classificationRef: null,
      minimumRate: null,
    });
    expect((await daily()).needLevel).toBe(1);
    expect((await listPayGaps(owner)).withoutLevel).toEqual([
      { employeeId: lee.id, name: 'Lee Rates' },
    ]);
    const choice = await getAwardLevelChoice(owner, lee.id);
    expect(choice).toMatchObject({ award: { code: AWARD }, suggestedRef: '902' });

    const input = { employeeId: lee.id, awardCode: AWARD, classificationRef: '902' };
    await expectCode(() => confirmAwardLevel(member, input), 'FORBIDDEN');
    await expectCode(() => confirmAwardLevel(outsider, input), 'NOT_FOUND');
    await expectCode(
      () => confirmAwardLevel(owner, { ...input, classificationRef: '555' }),
      'VALIDATION',
    );
    await confirmAwardLevel(owner, input);
    expect((await getEmployee(owner, lee.id))?.ratesNow).toMatchObject({
      payRate: '33.00',
      classification: 'Adult: Level 2',
    });
    expect((await listPayGaps(owner)).withoutLevel).toEqual([]);
  });

  it('does not let a level that was agreed be changed without a new agreement', async () => {
    const mia = await working('Mia', { payRate: '35' });
    await expectCode(
      () =>
        confirmAwardLevel(owner, {
          employeeId: mia.id,
          awardCode: AWARD,
          classificationRef: '902',
        }),
      'CONFLICT',
    );
  });

  it('lists a login with no staff profile, and links the profile made for it', async () => {
    const gap = (await listPayGaps(owner)).withoutProfile;
    expect(gap).toEqual([{ userId: member.userId, name: 'Max Member' }]);
    const terms = {
      firstName: 'Max',
      lastName: 'Member',
      email: mail('rates-mem'),
      employmentType: 'casual',
      positionTitle: 'Assistant',
      startDate: today,
      payBasis: 'hourly',
      payRate: '45',
    };
    await expectCode(
      () => createHire(owner, createHireSchema.parse({ ...terms, memberId: outsider.userId })),
      'NOT_FOUND',
    );
    const made = await createHire(
      owner,
      createHireSchema.parse({ ...terms, memberId: member.userId }),
    );
    expect((await getEmployee(owner, made.employeeId))?.userId).toBe(member.userId);
    expect((await listPayGaps(owner)).withoutProfile).toEqual([]);
    await expectCode(
      () => createHire(owner, createHireSchema.parse({ ...terms, memberId: member.userId })),
      'CONFLICT',
    );
  });
});

describe('who can see award rates', () => {
  const seenBy = (ctx: TenantContext) =>
    withRls(ctx, (tx) => tx.select({ id: employeeAwardRates.employeeId }).from(employeeAwardRates));

  it('shows someone only their own, and another business nothing', async () => {
    const ann = (await seenBy(owner))[0]!.id;
    const [row] = (await adminDb().execute(
      sql`select user_id from employees where id = ${ann}`,
    )) as unknown as { user_id: string }[];
    const mine = await seenBy(await contextFor(row!.user_id, tenant));
    expect(new Set(mine.map((item) => item.id))).toEqual(new Set([ann]));
    expect(await seenBy(member)).toEqual([]);
    expect(await seenBy(outsider)).toEqual([]);
    await expectCode(() => listPayGaps(member), 'FORBIDDEN');
    await expectCode(() => refreshAwardRates(member, ann), 'FORBIDDEN');
  });

  it('never changes or removes a row, and only takes one in the admin’s own name', async () => {
    await expect(
      withRls(owner, (tx) => tx.update(employeeAwardRates).set({ reason: 'first_read' })),
    ).rejects.toThrow();
    await expect(withRls(owner, (tx) => tx.delete(employeeAwardRates))).rejects.toThrow();
    const [row] = await adminDb()
      .select()
      .from(employeeAwardRates)
      .where(eq(employeeAwardRates.tenantId, tenant))
      .limit(1);
    const copy = { ...row!, id: undefined };
    await expect(
      withRls(owner, (tx) => tx.insert(employeeAwardRates).values({ ...copy, createdBy: null })),
    ).rejects.toThrow();
    await expect(
      withRls(member, (tx) =>
        tx.insert(employeeAwardRates).values({ ...copy, createdBy: member.userId }),
      ),
    ).rejects.toThrow();
  });
});
