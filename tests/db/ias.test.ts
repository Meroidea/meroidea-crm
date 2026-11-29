import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { basOverview, getBasStatement } from '@/modules/books/bas-queries';
import { lodgeBas, saveBasSettings } from '@/modules/books/bas-service';
import { getBooksSettings, listAccounts, listTaxCodes } from '@/modules/books/queries';
import {
  basSettingsSchema,
  lodgeBasSchema,
  moneySchema,
  setupBooksSchema,
  type BasSettingsFormValues,
} from '@/modules/books/schemas';
import { recordMoney, setupBooks } from '@/modules/books/service';
import { releasePayslips } from '@/modules/payroll/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
let tenant: string;
let users: string[];
let owner: TenantContext;
let employeeId: string;
let employeeUser: string;
let today: string;

const JUL = '2026-07-01_2026-07-31';
const AUG = '2026-08-01_2026-08-31';
const Q1 = '2026-07-01_2026-09-30';

const SETTINGS: BasSettingsFormValues = {
  gstRegistered: true,
  gstFrequency: 'quarterly',
  gstBasis: 'accrual',
  reportingMethod: 'simpler',
  paygWithholding: true,
  paygWithholdingFrequency: 'monthly',
  paygInstalments: 'none',
  instalmentAmount: '',
  instalmentRate: '',
  fuelTaxCredits: false,
  wineEqualisationTax: false,
  luxuryCarTax: false,
  fbtInstalments: false,
  lodgesThroughAgent: false,
};

/** A pay run of one payslip: gross and tax withheld, paid on `paid`. */
async function payslip(paid: string, gross: string, tax: string, release = true) {
  const db = adminDb();
  const [roster] = (await db.execute(sql`
    insert into rosters (tenant_id, starts_on, ends_on)
    values (${tenant}, ${paid}::date - 9, ${paid}::date - 3) returning id`)) as unknown as {
    id: string;
  }[];
  await db.execute(sql`
    insert into payslips (tenant_id, roster_id, employee_id, user_id, period_start, period_end,
      payment_date, employee_name, minutes, hourly_rate, gross, tax_withheld, net, super_rate,
      super_amount, currency, employment_type, lines)
    values (${tenant}, ${roster!.id}, ${employeeId}, ${employeeUser}, ${paid}::date - 9,
      ${paid}::date - 3, ${paid}::date, 'Wren Example', 0, 30, ${gross}::numeric,
      ${tax}::numeric, ${gross}::numeric - ${tax}::numeric, 12, 0, 'AUD', 'part_time', '[]'::jsonb)`);
  if (release) await releasePayslips(owner, roster!.id);
  return roster!.id;
}

const lodge = (periodKey: string, expectedNet: string) =>
  lodgeBas(
    owner,
    lodgeBasSchema.parse({
      periodKey,
      lodgedOn: today,
      atoReference: '',
      atoDocumentId: '',
      settle: true,
      expectedNet,
      acknowledged: true,
    }),
  );

beforeAll(async () => {
  const workspace = await createWorkspace('IAS Alpha', `ias-a-${stamp}@example.com`);
  tenant = workspace.tenantId;
  employeeUser = await addMember(tenant, `ias-e-${stamp}@example.com`, 'Wren Example', 'member');
  users = [workspace.ownerId, employeeUser];
  owner = await contextFor(workspace.ownerId, tenant);
  today = zonedToday(owner.tenant.timezone);
  await setupBooks(
    owner,
    setupBooksSchema.parse({ country: 'AU', startDate: '2026-07-01', financialYearStartMonth: 7 }),
  );
  await saveBasSettings(owner, basSettingsSchema.parse(SETTINGS));
  const [employee] = (await adminDb().execute(sql`
    insert into employees (tenant_id, first_name, last_name, email, user_id, status)
    values (${tenant}, 'Wren', 'Example', ${`wren-${stamp}@example.com`}, ${employeeUser}, 'active')
    returning id`)) as unknown as { id: string }[];
  employeeId = employee!.id;

  // July takings of 1,100 including 100 GST.
  const accounts = await listAccounts(owner);
  const codes = await listTaxCodes(owner);
  await recordMoney(
    owner,
    moneySchema.parse({
      kind: 'money_in',
      date: '2026-07-10',
      bankAccountId: accounts.find((a) => a.code === '090')!.id,
      description: 'Takings',
      amountsAre: 'inclusive',
      items: [
        {
          accountId: accounts.find((a) => a.code === '200')!.id,
          amount: '1100.00',
          taxCodeId: codes.find((t) => t.code === 'GST')!.id,
        },
      ],
    }),
  );
  await payslip('2026-07-15', '1000.00', '100.00');
  await payslip('2026-08-15', '1000.00', '120.00');
  await payslip('2026-09-15', '1000.00', '130.00');
}, 120_000);

afterAll(async () => {
  if (tenant) await destroyWorkspace(tenant, users);
}, 60_000);

describe('a quarterly GST reporter who withholds monthly', () => {
  it('lodges an IAS for July and August and a BAS for the quarter', async () => {
    const overview = (await basOverview(owner))!;
    const q1 = overview.periods.filter((row) => row.end <= '2026-09-30');
    expect(q1.map((row) => [row.form, row.key, row.dueDate])).toEqual([
      ['bas', Q1, '2026-10-28'],
      ['ias', AUG, '2026-09-21'],
      ['ias', JUL, '2026-08-21'],
    ]);
  });

  it('puts only the month’s withholding on each, and GST only on the BAS', async () => {
    const july = (await getBasStatement(owner, JUL))!;
    expect(july.statement).toMatchObject({
      form: 'ias',
      gst: false,
      withholdingFrom: '2026-07-01',
    });
    expect(july.labels).toMatchObject({ G1: '0', '1A': '0', W1: '1000', W2: '100', '4': '100' });
    expect(july.netPayable).toBe('100');
    const quarter = (await getBasStatement(owner, Q1))!;
    expect(quarter.statement).toMatchObject({
      form: 'bas',
      gst: true,
      withholdingFrom: '2026-09-01',
    });
    // The quarter's GST, and September's withholding only.
    expect(quarter.labels).toMatchObject({ G1: '1100', '1A': '100', W1: '1000', W2: '130' });
    expect(quarter.netPayable).toBe('230');
  });

  it('leaves the books open when an IAS is lodged, and carries a late payslip to the next one', async () => {
    await lodge(JUL, '100');
    expect((await getBooksSettings(owner))?.lockDate ?? null).toBeNull();
    // A July payslip released after July's IAS was lodged goes on August's.
    await payslip('2026-07-20', '500.00', '50.00');
    const august = (await getBasStatement(owner, AUG))!;
    expect(august.labels).toMatchObject({ W1: '1500', W2: '170' });
    expect(august.late?.until).toBe('2026-07-31');
    await lodge(AUG, '170');
  });

  it('lodges the quarter’s BAS beside the IASs, and that locks the quarter', async () => {
    await lodge(Q1, '230');
    expect((await getBooksSettings(owner))?.lockDate).toBe('2026-09-30');
    const lodged = (await getBasStatement(owner, Q1))!;
    expect(lodged.saved?.status).toBe('lodged');
    expect(lodged.labels).toMatchObject({ '1A': '100', W2: '130' });
  });
});

describe('each obligation is reported once', () => {
  it('refuses withholding already on a lodged statement after the settings change', async () => {
    // Quarterly withholding would put October to December on one BAS; October's IAS is lodged
    // first under monthly, so the quarter's BAS would report October twice.
    await payslip('2026-10-15', '1000.00', '90.00');
    await lodge('2026-10-01_2026-10-31', '90');
    await saveBasSettings(
      owner,
      basSettingsSchema.parse({ ...SETTINGS, paygWithholdingFrequency: 'quarterly' }),
    );
    const quarter = (await getBasStatement(owner, '2026-10-01_2026-12-31'))!;
    expect(quarter.statement.withholdingFrom).toBe('2026-10-01');
    // The database refuses it: October's withholding is already on a lodged IAS.
    const error = await lodge('2026-10-01_2026-12-31', quarter.netPayable).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).message).toBe(
      'Withholding for part of this period is already on a lodged statement',
    );
  });
});
