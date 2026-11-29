import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { endEmploymentSchema, employeeStpSchema } from '@/modules/hiring/staff-schemas';
import { getEmployeeStp } from '@/modules/hiring/staff-queries';
import { updateEmployeeStp } from '@/modules/hiring/staff-service';
import { getBasStatement } from '@/modules/books/bas-queries';
import { saveBasSettings } from '@/modules/books/bas-service';
import { basSettingsSchema, setupBooksSchema } from '@/modules/books/schemas';
import { entriesForSource, getEntry } from '@/modules/books/queries';
import { setupBooks } from '@/modules/books/service';
import { updatePayItems } from '@/modules/payroll/items';
import { withholdingFor } from '@/modules/payroll/payg';
import { getPayslip } from '@/modules/payroll/queries';
import { updatePayItemsSchema } from '@/modules/payroll/schemas';
import { releasePayslips, setTaxWithheld } from '@/modules/payroll/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let tenant: string;
let users: string[];
let owner: TenantContext;
let manager: TenantContext;
let member: TenantContext;
let employeeId: string;
let rosterId: string;
let payslipId: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

const items = (extra: Record<string, unknown> = {}) =>
  updatePayItemsSchema.parse({
    id: payslipId,
    items: [
      {
        kind: 'leave',
        stpCode: 'O',
        leaveKind: 'annual',
        title: 'Annual leave',
        hours: '7.6',
        rate: '30.00',
      },
      { kind: 'bonus', title: 'Christmas bonus', amount: '100.00' },
      { kind: 'allowance', stpCode: 'LD', title: 'Laundry', amount: '10.00' },
      { kind: 'salary_sacrifice', stpCode: 'S', title: 'Extra super', amount: '50.00' },
      { kind: 'deduction', stpCode: 'F', title: 'Union fees', amount: '20.00' },
    ],
    ...extra,
  });

beforeAll(async () => {
  const workspace = await createWorkspace('Payroll Items', `pi-${stamp}@example.com`);
  tenant = workspace.tenantId;
  const managerId = await addMember(
    tenant,
    `pi-mgr-${stamp}@example.com`,
    'Mia Manager',
    'manager',
  );
  const memberId = await addMember(tenant, `pi-mem-${stamp}@example.com`, 'Max Member', 'member');
  users = [workspace.ownerId, managerId, memberId];
  owner = await contextFor(workspace.ownerId, tenant);
  manager = await contextFor(managerId, tenant);
  member = await contextFor(memberId, tenant);
  await setupBooks(
    owner,
    setupBooksSchema.parse({ country: 'AU', startDate: '2026-07-01', financialYearStartMonth: 7 }),
  );
  await saveBasSettings(
    owner,
    basSettingsSchema.parse({
      gstRegistered: true,
      gstFrequency: 'quarterly',
      gstBasis: 'accrual',
      reportingMethod: 'simpler',
      paygWithholding: true,
      paygInstalments: 'none',
      fuelTaxCredits: false,
      wineEqualisationTax: false,
      luxuryCarTax: false,
      fbtInstalments: false,
      lodgesThroughAgent: false,
    }),
  );
  const db = adminDb();
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, '2026-11-09', '2026-11-22') returning id`)) as unknown as { id: string }[];
  rosterId = roster!.id;
  const [employee] = (await db.execute(sql`
    insert into employees (tenant_id, first_name, last_name, email, user_id, status, date_of_birth)
    values (${tenant}, 'Max', 'Member', ${`pi-emp-${stamp}@example.com`}, ${memberId}, 'active', '1995-04-02')
    returning id`)) as unknown as { id: string }[];
  employeeId = employee!.id;
  await db.execute(sql`
    insert into employee_payroll_details (tenant_id, employee_id, tax_file_number_ciphertext,
      tax_resident, claims_tax_free_threshold, has_study_loan)
    values (${tenant}, ${employeeId}, 'sealed', true, true, false)`);
  const [payslip] = (await db.execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, currency, employment_type, lines)
    values (${tenant}, ${rosterId}, ${employeeId}, ${memberId}, '2026-11-09', '2026-11-22',
      '2026-11-25', 'Max Member', 1200, 30, 600, 0, 600, 12, 72, 'AUD', 'part_time',
      ${JSON.stringify([
        {
          title: 'Ordinary hours',
          kind: 'ordinary',
          minutes: 1200,
          units: null,
          rate: '30.00',
          multiplier: '1.00',
          amount: '600.00',
          superable: true,
          clause: null,
        },
      ])}::jsonb)
    returning id`)) as unknown as { id: string }[];
  payslipId = payslip!.id;
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users);
}, 60_000);

describe('pay items on a draft payslip', () => {
  it('are for whoever runs payroll', async () => {
    await expectCode(() => updatePayItems(member, items()), 'FORBIDDEN');
  });

  it('work out gross, salary sacrifice, super on superable pay, tax and net again', async () => {
    const result = await updatePayItems(owner, items());
    expect(result.taxRecalculated).toBe(true);
    const payslip = await getPayslip(owner, payslipId);
    // 600 worked + 228 leave + 100 bonus + 10 laundry.
    expect(payslip?.gross).toBe('938.00');
    expect(payslip?.salarySacrificeSuper).toBe('50.00');
    expect(payslip?.postTaxDeductions).toBe('20.00');
    // 12% of 928 (laundry is not ordinary time earnings).
    expect(payslip?.superAmount).toBe('111.36');
    const tax = withholdingFor({
      grossCents: 88_800,
      weeks: 2,
      paymentDate: '2026-11-25',
      employmentType: 'part_time',
      declaration: {
        hasTaxFileNumber: true,
        taxResident: true,
        claimsTaxFreeThreshold: true,
        hasStudyLoan: false,
      },
    });
    expect(tax.calculated).toBe(true);
    const taxCents = tax.calculated ? tax.cents : 0;
    expect(payslip?.taxWithheld).toBe((taxCents / 100).toFixed(2));
    expect(payslip?.net).toBe(((88_800 - taxCents - 2_000) / 100).toFixed(2));
    const leave = payslip?.lines.find((line) => line.kind === 'leave');
    expect(leave).toMatchObject({
      amount: '228.00',
      stpCode: 'O',
      leaveKind: 'annual',
      minutes: 456,
    });
  });

  it('keeps tax typed by hand when items change', async () => {
    await setTaxWithheld(owner, { id: payslipId, taxWithheld: '50.00' });
    const result = await updatePayItems(owner, items());
    expect(result.taxRecalculated).toBe(false);
    const payslip = await getPayslip(owner, payslipId);
    expect(payslip?.taxWithheld).toBe('50.00');
    expect(payslip?.net).toBe('818.00');
  });

  it('refuses deductions larger than what is left after tax', async () => {
    const big = updatePayItemsSchema.parse({
      id: payslipId,
      items: [{ kind: 'deduction', stpCode: null, title: 'Staff purchase', amount: '900.00' }],
    });
    await expectCode(() => updatePayItems(owner, big), 'VALIDATION');
  });

  it('post wages, super with salary sacrifice, PAYG, deductions and net pay when released', async () => {
    await releasePayslips(owner, rosterId);
    const [entry] = await entriesForSource(owner, 'payslip', payslipId);
    const detail = await getEntry(owner, entry!.id);
    expect(detail?.lines.map((line) => [line.accountCode, line.debit, line.credit])).toEqual([
      ['477', '938.00', '0.00'],
      ['478', '111.36', '0.00'],
      ['826', '0.00', '161.36'],
      ['825', '0.00', '50.00'],
      ['827', '0.00', '20.00'],
      ['803', '0.00', '818.00'],
    ]);
    await expectCode(() => updatePayItems(owner, items()), 'CONFLICT');
  });

  it('reports W1 as gross less salary sacrifice on the BAS', async () => {
    const statement = await getBasStatement(owner, '2026-10-01_2026-12-31');
    expect(statement?.labels.W1).toBe('888');
    expect(statement?.labels.W2).toBe('50');
  });
});

describe('STP details for a person', () => {
  it('say what is missing until filled in', async () => {
    const view = await getEmployeeStp(owner, employeeId);
    expect(view?.status.taxTreatment).toBe('RTXXXX');
    expect(view?.status.missing).toContain('Address');
    expect(view?.status.missing).toContain('Start date (an accepted contract)');
  });

  it('take a structured address and income type, checked by the database too', async () => {
    await updateEmployeeStp(
      owner,
      employeeStpSchema.parse({
        id: employeeId,
        addressLine1: '1 Example Street',
        addressSuburb: 'Sydney',
        addressState: 'NSW',
        addressPostcode: '2000',
        addressCountry: 'AU',
        incomeType: 'SAW',
      }),
    );
    const view = await getEmployeeStp(owner, employeeId);
    expect(view?.status.missing).not.toContain('Address');
    expect(view?.status.missing).not.toContain('State and postcode');
  });

  it('need a country for a working holiday maker, and a well-formed tax treatment code', () => {
    expect(
      employeeStpSchema.safeParse({ id: employeeId, incomeType: 'WHM', addressCountry: 'AU' })
        .success,
    ).toBe(false);
    expect(
      employeeStpSchema.safeParse({ id: employeeId, incomeType: 'SAW', taxTreatmentCode: 'RT' })
        .success,
    ).toBe(false);
  });

  it('let only someone who may see tax details choose a tax treatment code', async () => {
    const input = employeeStpSchema.parse({
      id: employeeId,
      addressLine1: '1 Example Street',
      addressSuburb: 'Sydney',
      addressState: 'NSW',
      addressPostcode: '2000',
      incomeType: 'SAW',
      taxTreatmentCode: 'RNXXXX',
    });
    if (!manager.grants.has('employees.view_sensitive') && manager.grants.has('employees.manage')) {
      await expectCode(() => updateEmployeeStp(manager, input), 'FORBIDDEN');
    }
    await updateEmployeeStp(owner, input);
    expect((await getEmployeeStp(owner, employeeId))?.status.taxTreatment).toBe('RNXXXX');
  });

  it('require a cessation reason when employment ends', () => {
    expect(endEmploymentSchema.safeParse({ id: employeeId, endedOn: '2026-11-30' }).success).toBe(
      false,
    );
    expect(
      endEmploymentSchema.safeParse({ id: employeeId, endedOn: '2026-11-30', cessationType: 'V' })
        .success,
    ).toBe(true);
  });
});
