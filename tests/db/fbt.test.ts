import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { fbtYearReport } from '@/modules/books/fbt-queries';
import { deleteFbtBenefit, saveFbtBenefit } from '@/modules/books/fbt-service';
import { fbtBenefitSchema } from '@/modules/books/schemas';
import type { TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let tenant: string;
let otherTenant: string;
let users: string[];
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

const benefit = (fields: Record<string, unknown>) =>
  fbtBenefitSchema.parse({
    id: null,
    fbtYear: 2026,
    recipient: 'Ava Example',
    description: '',
    gstCreditable: true,
    employeeContribution: '',
    ...fields,
  });

beforeAll(async () => {
  const workspace = await createWorkspace('FBT Alpha', `fbt-a-${stamp}@example.com`);
  const other = await createWorkspace('FBT Beta', `fbt-b-${stamp}@example.com`);
  tenant = workspace.tenantId;
  otherTenant = other.tenantId;
  const memberId = await addMember(tenant, `fbt-m-${stamp}@example.com`, 'Max Member', 'member');
  users = [workspace.ownerId, memberId, other.ownerId];
  owner = await contextFor(workspace.ownerId, tenant);
  member = await contextFor(memberId, tenant);
  outsider = await contextFor(other.ownerId, otherTenant);
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users.slice(0, 2));
  if (otherTenant) await destroyWorkspace(otherTenant, users.slice(2));
}, 60_000);

describe('the FBT return worksheet', () => {
  it('works out each taxable value on the server from what was entered', async () => {
    // A $45,000 car all year, $1,000 paid by the employee: $9,000 − $1,000.
    const car = await saveFbtBenefit(
      owner,
      benefit({
        category: 'car_statutory',
        baseValue: '45000',
        daysAvailable: '365',
        employeeContribution: '1000',
      }),
    );
    expect(car.taxableValue).toBe('8000.00');
    // A $100,000 loan at 3% all year: (8.27% − 3%) × $100,000 = $5,270, no GST credits.
    const loan = await saveFbtBenefit(
      owner,
      benefit({
        category: 'loan',
        gstCreditable: false,
        loanBalance: '100000',
        loanRate: '3',
        loanDays: '365',
      }),
    );
    expect(loan.taxableValue).toBe('5270.00');
    await saveFbtBenefit(
      owner,
      benefit({ category: 'meal_entertainment', gstCreditable: false, value: '500' }),
    );
    const report = await fbtYearReport(owner, 2026);
    expect(report.due).toEqual({ self: '2027-05-21', agent: '2027-06-25' });
    expect(report.result).toMatchObject({
      type1Cents: 800_000,
      type2Cents: 577_000,
      // 800,000 × 2.0802 + 577,000 × 1.8868 = 1,664,160 + 1,088,684.
      taxableAmountCents: 2_752_844,
      fbtCents: 1_293_837,
    });
    // Meal entertainment is not reported: (8,000 + 5,270) × 1.8868.
    expect(report.result?.reportable).toEqual([
      { recipient: 'Ava Example', taxableCents: 1_327_000, amountCents: 2_503_784 },
    ]);
    expect(report.instalmentsCents).toBe(0);
  });

  it('needs the figures its category is worked out from, and a year with rates', async () => {
    expect(
      fbtBenefitSchema.safeParse({
        id: null,
        fbtYear: 2026,
        recipient: 'Ava Example',
        description: '',
        gstCreditable: true,
        employeeContribution: '',
        category: 'car_statutory',
      }).success,
    ).toBe(false);
    await expectCode(
      () => saveFbtBenefit(owner, benefit({ fbtYear: 2019, category: 'residual', value: '10' })),
      'CONFLICT',
    );
    await expectCode(
      () =>
        saveFbtBenefit(
          owner,
          benefit({ category: 'car_statutory', baseValue: '1000', daysAvailable: '366' }),
        ),
      'VALIDATION',
    );
  });

  it('removes a benefit by marking it, keeping the row', async () => {
    const { id } = await saveFbtBenefit(
      owner,
      benefit({ category: 'residual', gstCreditable: false, value: '100' }),
    );
    await deleteFbtBenefit(owner, { id });
    const report = await fbtYearReport(owner, 2026);
    expect(report.benefits.some((row) => row.id === id)).toBe(false);
  });
});

describe('who sees it', () => {
  it('is for whoever prepares the tax reporting, and shows another business nothing', async () => {
    await expectCode(() => fbtYearReport(member, 2026), 'FORBIDDEN');
    const seen = (await withRls(member, (tx) =>
      tx.execute(sql`select count(*)::int as n from fbt_benefits`),
    )) as unknown as { n: number }[];
    expect(seen[0]?.n).toBe(0);
    expect((await fbtYearReport(outsider, 2026)).benefits).toEqual([]);
  });
});
