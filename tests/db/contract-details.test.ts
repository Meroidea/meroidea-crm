import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { tenants } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { saveContractDetails } from '@/modules/hiring/contract-details-service';
import { hasBlanks } from '@/modules/hiring/contract-format';
import { getHiringDefaults } from '@/modules/hiring/hiring-defaults';
import { getOfferByToken } from '@/modules/hiring/public';
import { getEmployee } from '@/modules/hiring/queries';
import { createHireSchema } from '@/modules/hiring/schemas';
import { createHire, sendContract } from '@/modules/hiring/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { fillContract } from '../support/contracts';
import {
  addMember,
  contextFor,
  createWorkspace,
  destroyWorkspace,
  handedOver,
} from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;

let alphaTenant: string;
let betaTenant: string;
let alphaUsers: string[] = [];
let betaUsers: string[] = [];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const hire = (overrides: Record<string, unknown> = {}) =>
  createHireSchema.parse({
    firstName: 'Sam',
    lastName: 'Starter',
    email: mail(`sam-${Math.random().toString(36).slice(2)}`),
    employmentType: 'part_time',
    positionTitle: 'Assistant',
    startDate: '2031-03-03',
    hoursPerWeek: '20',
    payBasis: 'hourly',
    payRate: '35.50',
    awardCode: 'MA000002',
    awardName: 'Example Award 2020',
    classification: 'Adult: Level 2',
    classificationRef: '101',
    minimumRate: '31.20',
    ...overrides,
  });

const details = {
  fields: { duties: 'Serve customers', workLocation: '1 Sample Street' },
  clauses: [],
  extra: [],
};

beforeAll(async () => {
  const alpha = await createWorkspace('Details Alpha', mail('details-alpha'));
  const memberId = await addMember(alpha.tenantId, mail('details-mem'), 'Max Member', 'member');
  const beta = await createWorkspace('Details Beta', mail('details-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  alphaUsers = [alpha.ownerId, memberId];
  betaUsers = [beta.ownerId];
  await adminDb().update(tenants).set({ industry: 'restaurant' }).where(eq(tenants.id, betaTenant));
  owner = await contextFor(alpha.ownerId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
}, 120_000);

afterAll(async () => {
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('filling in a contract', () => {
  it('is for people who can hire, in their own business only', async () => {
    const { contractId } = await createHire(owner, hire());
    await expectCode(() => saveContractDetails(member, { id: contractId, details }), 'FORBIDDEN');
    await expectCode(() => saveContractDetails(outsider, { id: contractId, details }), 'NOT_FOUND');
  });

  it('must be finished before the contract is sent, and is fixed afterwards', async () => {
    const { contractId, employeeId } = await createHire(owner, hire());
    await expectCode(() => sendContract(owner, contractId), 'VALIDATION');
    await fillContract(owner, contractId);
    const token = handedOver(await sendContract(owner, contractId)).split('/offer/')[1] ?? '';
    const offer = await getOfferByToken(token);
    expect(offer?.body).toContain('Sample main duties');
    expect(hasBlanks(offer?.body ?? '[[x]]')).toBe(false);
    await expectCode(() => saveContractDetails(owner, { id: contractId, details }), 'CONFLICT');
    expect((await getEmployee(owner, employeeId))?.contract?.body).toBe(offer?.body);
  });

  it('keeps only what this kind of contract asks for', async () => {
    const { contractId, employeeId } = await createHire(owner, hire({ employmentType: 'casual' }));
    await saveContractDetails(owner, {
      id: contractId,
      details: { ...details, fields: { ...details.fields, insurance: 'Hidden', gst: ' ' } },
    });
    expect((await getEmployee(owner, employeeId))?.contract?.details.fields).toEqual(
      details.fields,
    );
  });
});

describe('what the next hire starts from', () => {
  it('is the last contract for the position in this business, and no other', async () => {
    const first = await createHire(owner, hire({ positionTitle: 'Florist' }));
    await saveContractDetails(owner, {
      id: first.contractId,
      details: {
        fields: { duties: 'Arrange flowers', workPattern: 'Monday 9 am to 2 pm' },
        clauses: ['property'],
        extra: [{ heading: 'Private', text: 'Agreed with one person' }],
      },
    });
    const next = await createHire(owner, hire({ positionTitle: 'florist' }));
    const started = (await getEmployee(owner, next.employeeId))?.contract?.details;
    expect(started?.fields.duties).toBe('Arrange flowers');
    expect(started?.fields.workPattern).toBeUndefined();
    expect(started).toMatchObject({ clauses: ['property'], extra: [] });

    const other = await createHire(outsider, hire({ positionTitle: 'Florist' }));
    expect(
      (await getEmployee(outsider, other.employeeId))?.contract?.details.fields.duties,
    ).toBeUndefined();
  });

  it('suggests an award from the kind of business until one has been used', async () => {
    const fresh = await createWorkspace('Details Gamma', mail('details-gamma'));
    try {
      await adminDb()
        .update(tenants)
        .set({ industry: 'restaurant' })
        .where(eq(tenants.id, fresh.tenantId));
      const ctx = await contextFor(fresh.ownerId, fresh.tenantId);
      expect(await getHiringDefaults(ctx)).toMatchObject({
        award: { code: 'MA000119' },
        awardIsSuggestion: true,
        positions: [],
      });
      await createHire(ctx, hire({ positionTitle: 'Clerk' }));
      expect(await getHiringDefaults(ctx)).toMatchObject({
        award: { code: 'MA000002' },
        awardIsSuggestion: false,
        positions: [{ title: 'Clerk', classificationRef: '101' }],
      });
    } finally {
      await destroyWorkspace(fresh.tenantId, [fresh.ownerId]);
    }
  });

  it('is not for people who cannot hire', async () => {
    await expectCode(() => getHiringDefaults(member), 'FORBIDDEN');
  });
});

describe('a date of birth given when hiring', () => {
  it('is saved with the person and must be before they start', async () => {
    const { employeeId, warnings } = await createHire(owner, hire({ dateOfBirth: '2014-06-02' }));
    expect((await getEmployee(owner, employeeId))?.dateOfBirth).toBe('2014-06-02');
    expect(warnings.join(' ')).toMatch(/under 18/);
    await expectCode(() => createHire(owner, hire({ dateOfBirth: '2031-03-03' })), 'VALIDATION');
  });
});
