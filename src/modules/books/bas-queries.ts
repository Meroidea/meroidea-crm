import 'server-only';

import { sql } from 'drizzle-orm';

import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import {
  attributeSettlement,
  computeBas,
  EMPTY_MANUAL,
  itemFromLedgerLine,
  labelsToStrings,
  parsePeriodKey,
  periodContaining,
  periodKey,
  statementFor,
  statementsBetween,
  addDays,
  type BasCheck,
  type BasItem,
  type BasLabel,
  type BasManualInputs,
  type BasRegistrations,
  type BasResult,
  type CashDocumentLine,
  type GLabel,
  type GstBasis,
  type GstFrequency,
  type InstalmentFrequency,
  type LedgerTaxLine,
  type ReportingMethod,
  type ScheduleSettings,
  type Statement,
  type StatementForm,
  type WithholdingFrequency,
} from './bas';
import { formatCents, parseCents, toCents } from './money';
import type { AccountType, TaxAppliesTo, TaxKind } from './packs';
import type { BasManualValues } from './schemas';

/**
 * Reading the Business Activity Statement (ADR-095). A statement is worked out from the ledger
 * every time it is shown; a lodged one is worked out as it stood when it was lodged (entries
 * made after `lodged_at` are left out) and its stored labels are what it shows.
 */

export type BasSettingsView = {
  saved: boolean;
  gstRegistered: boolean;
  gstFrequency: GstFrequency;
  gstBasis: GstBasis;
  reportingMethod: ReportingMethod;
  paygWithholding: boolean;
  paygWithholdingFrequency: WithholdingFrequency | null;
  paygInstalments: 'none' | 'amount' | 'rate';
  paygInstalmentFrequency: InstalmentFrequency;
  instalmentAmount: string | null;
  instalmentRate: string | null;
  fuelTaxCredits: boolean;
  wineEqualisationTax: boolean;
  luxuryCarTax: boolean;
  fbtInstalments: boolean;
  lodgesThroughAgent: boolean;
};

const DEFAULT_SETTINGS: BasSettingsView = {
  saved: false,
  gstRegistered: true,
  gstFrequency: 'quarterly',
  gstBasis: 'accrual',
  reportingMethod: 'simpler',
  paygWithholding: false,
  paygWithholdingFrequency: null,
  paygInstalments: 'none',
  paygInstalmentFrequency: 'quarterly',
  instalmentAmount: null,
  instalmentRate: null,
  fuelTaxCredits: false,
  wineEqualisationTax: false,
  luxuryCarTax: false,
  fbtInstalments: false,
  lodgesThroughAgent: false,
};

type BooksBasics = { startDate: string; financialYearStartMonth: number; currency: string };

async function readSettings(tx: Tx, ctx: TenantContext): Promise<BasSettingsView> {
  const [row] = (await tx.execute(sql`
    select gst_registered as "gstRegistered", gst_frequency as "gstFrequency",
           gst_basis as "gstBasis", reporting_method as "reportingMethod",
           payg_withholding as "paygWithholding", payg_instalments as "paygInstalments",
           instalment_amount::text as "instalmentAmount", instalment_rate::text as "instalmentRate",
           fuel_tax_credits as "fuelTaxCredits", wine_equalisation_tax as "wineEqualisationTax",
           luxury_car_tax as "luxuryCarTax", fbt_instalments as "fbtInstalments",
           lodges_through_agent as "lodgesThroughAgent",
           payg_withholding_frequency as "paygWithholdingFrequency",
           payg_instalment_frequency as "paygInstalmentFrequency"
    from bas_settings where tenant_id = ${ctx.tenantId}`)) as unknown as Omit<
    BasSettingsView,
    'saved'
  >[];
  return row ? { ...row, saved: true } : DEFAULT_SETTINGS;
}

async function readBasics(tx: Tx, ctx: TenantContext): Promise<BooksBasics | null> {
  const [row] = (await tx.execute(sql`
    select s.start_date::text as "startDate",
           s.financial_year_start_month as "financialYearStartMonth",
           t.default_currency as currency
    from ledger_settings s join tenants t on t.id = s.tenant_id
    where s.tenant_id = ${ctx.tenantId}`)) as unknown as BooksBasics[];
  return row ?? null;
}

export async function getBasSettings(ctx: TenantContext): Promise<BasSettingsView> {
  requirePermission(ctx, 'books.view');
  return withRls(ctx, (tx) => readSettings(tx, ctx));
}

/** Which statements the business lodges, and what each carries (ADR-101). */
export function scheduleOf(settings: BasSettingsView): ScheduleSettings {
  return {
    gstRegistered: settings.gstRegistered,
    gstFrequency: settings.gstFrequency,
    paygWithholding: settings.paygWithholding,
    withholdingFrequency: settings.paygWithholdingFrequency,
    paygInstalments: settings.paygInstalments,
    instalmentFrequency: settings.paygInstalmentFrequency,
    fbtInstalments: settings.fbtInstalments,
  };
}

export function registrationsOf(settings: BasSettingsView): BasRegistrations {
  return {
    gst: settings.gstRegistered,
    paygWithholding: settings.paygWithholding,
    fuelTaxCredits: settings.fuelTaxCredits,
    wineEqualisationTax: settings.wineEqualisationTax,
    luxuryCarTax: settings.luxuryCarTax,
    fbtInstalments: settings.fbtInstalments,
  };
}

type ReturnRow = {
  id: string;
  periodStart: string;
  periodEnd: string;
  frequency: GstFrequency;
  basis: GstBasis;
  reportingMethod: ReportingMethod;
  form: StatementForm;
  withholdingFrom: string | null;
  includesInstalments: boolean;
  includesFbt: boolean;
  status: 'draft' | 'lodged';
  manual: Partial<Record<keyof BasManualValues, string | null>>;
  notes: string | null;
  labels: Record<string, string> | null;
  gstOnSales: string | null;
  gstOnPurchases: string | null;
  paygWithheld: string | null;
  netPayable: string | null;
  dueDate: string | null;
  lodgedOn: string | null;
  lodgedAt: Date | null;
  lodgedByName: string | null;
  atoReference: string | null;
  atoDocumentId: string | null;
  settlementEntryId: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
};

const RETURN_COLUMNS = sql`
  r.id, r.period_start::text as "periodStart", r.period_end::text as "periodEnd", r.frequency,
  r.basis, r.reporting_method as "reportingMethod", r.form,
  r.withholding_from::text as "withholdingFrom", r.includes_instalments as "includesInstalments",
  r.includes_fbt as "includesFbt", r.status, r.manual, r.notes, r.labels,
  r.gst_on_sales::text as "gstOnSales", r.gst_on_purchases::text as "gstOnPurchases",
  r.payg_withheld::text as "paygWithheld", r.net_payable::text as "netPayable",
  r.due_date::text as "dueDate", r.lodged_on::text as "lodgedOn", r.lodged_at as "lodgedAt",
  u.full_name as "lodgedByName", r.ato_reference as "atoReference",
  r.ato_document_id as "atoDocumentId",
  r.settlement_entry_id as "settlementEntryId", r.voided_at as "voidedAt",
  r.void_reason as "voidReason"`;

/** Raw queries return timestamps as text; the window compares instants. */
const asDate = (value: Date | string | null | undefined): Date | null =>
  value === null || value === undefined ? null : value instanceof Date ? value : new Date(value);

// ---------------------------------------------------------------------------------------------
// The list of periods

export type BasPeriodRow = {
  key: string;
  form: StatementForm;
  frequency: GstFrequency;
  label: string;
  start: string;
  end: string;
  dueDate: string;
  status: 'lodged' | 'draft' | 'not_started' | 'in_progress';
  overdue: boolean;
  netPayable: string | null;
  lodgedOn: string | null;
};

export type BasOverview = {
  settings: BasSettingsView;
  booksStart: string;
  today: string;
  periods: BasPeriodRow[];
  /** The earliest period ended but not lodged: what to do next. */
  nextDue: BasPeriodRow | null;
};

/**
 * Every statement period from when the books began to the one running now, newest first, with
 * what has been lodged. Lodged statements keep the frequency they were lodged under, so a
 * business that changes frequency still sees its history.
 */
export async function basOverview(ctx: TenantContext): Promise<BasOverview | null> {
  requirePermission(ctx, 'books.view');
  return withRls(ctx, async (tx) => {
    const basics = await readBasics(tx, ctx);
    if (!basics) return null;
    const settings = await readSettings(tx, ctx);
    const today = zonedToday(ctx.tenant.timezone);
    const returns = (await tx.execute(sql`
      select ${RETURN_COLUMNS}
      from bas_returns r left join users u on u.id = r.lodged_by
      where r.tenant_id = ${ctx.tenantId} and r.voided_at is null
      order by r.period_end desc
      limit 200`)) as unknown as ReturnRow[];

    const options = { agent: settings.lodgesThroughAgent, limit: 40 };
    // Up to the end of the running quarter (or year, for an annual return), leaving out any
    // statement that has not begun: the running BAS shows as in progress, next month's IAS not.
    const schedule = scheduleOf(settings);
    const horizon =
      schedule.gstRegistered && schedule.gstFrequency === 'annual'
        ? periodContaining(today, 'annual', basics.financialYearStartMonth).end
        : periodContaining(today, 'quarterly', basics.financialYearStartMonth).end;
    const periods = statementsBetween(
      basics.startDate,
      horizon,
      schedule,
      basics.financialYearStartMonth,
      options,
    ).filter((period) => period.start <= today);
    const rows: BasPeriodRow[] = periods.map((period) => {
      const saved = returns.find(
        (r) => r.periodStart === period.start && r.periodEnd === period.end,
      );
      const ended = period.end < today;
      return {
        key: period.key,
        form: period.form,
        frequency: period.frequency,
        label: period.label,
        start: period.start,
        end: period.end,
        dueDate: saved?.dueDate ?? period.dueDate,
        status:
          saved?.status === 'lodged'
            ? 'lodged'
            : saved
              ? 'draft'
              : ended
                ? 'not_started'
                : 'in_progress',
        overdue: saved?.status !== 'lodged' && period.dueDate < today,
        netPayable: saved?.status === 'lodged' ? saved.netPayable : null,
        lodgedOn: saved?.lodgedOn ?? null,
      };
    });
    // Lodged statements of another frequency (before a change) stay listed.
    for (const saved of returns) {
      if (saved.status !== 'lodged') continue;
      if (rows.some((row) => row.start === saved.periodStart && row.end === saved.periodEnd))
        continue;
      const period = periodContaining(
        saved.periodStart,
        saved.frequency,
        basics.financialYearStartMonth,
      );
      rows.push({
        key: periodKey(saved.periodStart, saved.periodEnd),
        form: saved.form,
        frequency: saved.frequency,
        label: period.label,
        start: saved.periodStart,
        end: saved.periodEnd,
        dueDate: saved.dueDate ?? period.dueDate,
        status: 'lodged',
        overdue: false,
        netPayable: saved.netPayable,
        lodgedOn: saved.lodgedOn,
      });
    }
    rows.sort((a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0));
    const waiting = rows
      .filter((row) => row.status !== 'lodged' && row.end < today)
      .sort((a, b) => (a.end < b.end ? -1 : 1));
    return {
      settings,
      booksStart: basics.startDate,
      today,
      periods: rows,
      nextDue: waiting[0] ?? null,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// One statement

/** Stored text amounts → the cents the calculation works in. */
export function manualInputs(
  stored: Partial<Record<keyof BasManualValues, string | null>> | null,
  settings: BasSettingsView,
): BasManualInputs {
  const value = stored ?? {};
  const cents = (key: keyof BasManualValues): bigint => {
    const text = (value[key] ?? '').trim();
    if (!text) return 0n;
    const negative = text.startsWith('-');
    const parsed = parseCents(negative ? text.slice(1) : text);
    if (parsed === null) return 0n;
    return negative ? -parsed : parsed;
  };
  const optional = (key: keyof BasManualValues): bigint | null =>
    (value[key] ?? '').trim() ? cents(key) : null;
  const text = (key: keyof BasManualValues) => (value[key] ?? '').trim() || null;
  return {
    ...EMPTY_MANUAL,
    g7: cents('g7'),
    g13: cents('g13'),
    g15: cents('g15'),
    g18: cents('g18'),
    w1Other: cents('w1Other'),
    w2Other: cents('w2Other'),
    w3: cents('w3'),
    w4: cents('w4'),
    instalmentOption: settings.paygInstalments,
    // The notice's amount and rate come from the settings unless this statement says otherwise.
    t7: optional('t7') ?? toCents(settings.instalmentAmount),
    t8: optional('t8'),
    t9: optional('t9'),
    t1: cents('t1'),
    t2: text('t2') ?? settings.instalmentRate,
    t3: text('t3'),
    t4: text('t4'),
    b5: cents('b5'),
    c1: cents('c1'),
    d1: cents('d1'),
    e1: cents('e1'),
    f1: cents('f1'),
    a6: cents('a6'),
    b6: cents('b6'),
    a7: cents('a7'),
    c7: cents('c7'),
    d7: cents('d7'),
  };
}

type Window = {
  from: string;
  to: string;
  asOf: Date;
  /** Late entries: dated on or before `lateUntil` and made after `since`. */
  since: Date | null;
  lateUntil: string | null;
};

/** The window a ledger entry must fall in: in the period, or a late entry for a lodged one. */
function windowSql(window: Window) {
  return sql`e.created_at <= ${window.asOf.toISOString()}::timestamptz
    and (e.date between ${window.from}::date and ${window.to}::date
         ${
           window.since && window.lateUntil
             ? sql`or (e.date < ${window.from}::date and e.date <= ${window.lateUntil}::date
                       and e.created_at > ${window.since.toISOString()}::timestamptz)`
             : sql``
         })`;
}

type AccountInfo = {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  defaultTaxCodeId: string | null;
};
type TaxInfo = { id: string; code: string; kind: TaxKind; appliesTo: TaxAppliesTo; rate: string };

async function accrualItems(tx: Tx, ctx: TenantContext, window: Window): Promise<BasItem[]> {
  const rows = (await tx.execute(sql`
    select e.id as "entryId", e.number as "entryNumber", e.date::text as date,
           e.description, (e.date < ${window.from}::date) as late,
           a.id as "accountId", a.code as "accountCode", a.name as "accountName",
           a.type as "accountType", t.id as "taxCodeId", t.code as "taxCode",
           t.kind as "taxKind", t.applies_to as "taxAppliesTo", t.rate::text as "taxRate",
           u.kind as "accountUsualKind", u.rate::text as "accountUsualRate",
           l.debit::text as debit, l.credit::text as credit, l.tax_amount::text as "taxAmount"
    from ledger_lines l
    join ledger_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
    join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
    left join ledger_tax_codes t on t.tenant_id = l.tenant_id and t.id = l.tax_code_id
    left join ledger_tax_codes u on u.tenant_id = a.tenant_id and u.id = a.default_tax_code_id
    left join ledger_entries o on o.tenant_id = e.tenant_id and o.id = e.reverses_entry_id
    where l.tenant_id = ${ctx.tenantId} and not e.payroll
      and e.source_type is distinct from 'bas_return'
      and ${windowSql(window)}
      and (l.tax_code_id is not null
           or (a.type in ('income', 'expense')
               and coalesce(o.kind, e.kind) in ('money_in', 'money_out')))
    order by e.date, e.number, l.position`)) as unknown as LedgerTaxLine[];
  return rows.map(itemFromLedgerLine);
}

async function cashItems(
  tx: Tx,
  ctx: TenantContext,
  window: Window,
  accounts: Map<string, AccountInfo>,
  taxCodes: Map<string, TaxInfo>,
): Promise<BasItem[]> {
  // Money in and money out are cash already; invoices and bills count when paid.
  const direct = (await tx.execute(sql`
    select e.id as "entryId", e.number as "entryNumber", e.date::text as date,
           e.description, (e.date < ${window.from}::date) as late,
           a.id as "accountId", a.code as "accountCode", a.name as "accountName",
           a.type as "accountType", t.id as "taxCodeId", t.code as "taxCode",
           t.kind as "taxKind", t.applies_to as "taxAppliesTo", t.rate::text as "taxRate",
           u.kind as "accountUsualKind", u.rate::text as "accountUsualRate",
           l.debit::text as debit, l.credit::text as credit, l.tax_amount::text as "taxAmount"
    from ledger_lines l
    join ledger_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
    join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
    left join ledger_tax_codes t on t.tenant_id = l.tenant_id and t.id = l.tax_code_id
    left join ledger_tax_codes u on u.tenant_id = a.tenant_id and u.id = a.default_tax_code_id
    left join ledger_entries o on o.tenant_id = e.tenant_id and o.id = e.reverses_entry_id
    where l.tenant_id = ${ctx.tenantId} and not e.payroll
      and coalesce(o.kind, e.kind) in ('money_in', 'money_out')
      and ${windowSql(window)}
      and (l.tax_code_id is not null or a.type in ('income', 'expense'))
    order by e.date, e.number, l.position`)) as unknown as LedgerTaxLine[];

  const settlements = (await tx.execute(sql`
    select entry_id as "entryId", entry_number as "entryNumber", entry_date::text as date,
           description, late, sign, document_kind as "documentKind", allocated::text as allocated,
           lines
    from app.bas_cash_settlements(
      ${window.from}::date, ${window.to}::date, ${window.lateUntil}::date,
      ${window.since?.toISOString() ?? null}::timestamptz, ${window.asOf.toISOString()}::timestamptz)
    order by entry_date, entry_number`)) as unknown as {
    entryId: string;
    entryNumber: number;
    date: string;
    description: string;
    late: boolean;
    sign: number;
    documentKind: 'invoice' | 'bill';
    allocated: string;
    lines: {
      account_id: string;
      tax_code_id: string | null;
      net: number | string;
      tax: number | string;
    }[];
  }[];

  const items = direct.map(itemFromLedgerLine);
  for (const settlement of settlements) {
    const lines: CashDocumentLine[] = [];
    for (const line of settlement.lines) {
      const account = accounts.get(line.account_id);
      if (!account) continue;
      const tax = line.tax_code_id ? taxCodes.get(line.tax_code_id) : undefined;
      const usual = account.defaultTaxCodeId ? taxCodes.get(account.defaultTaxCodeId) : undefined;
      lines.push({
        accountId: account.id,
        accountCode: account.code,
        accountName: account.name,
        accountType: account.type,
        taxCodeId: tax?.id ?? null,
        taxCode: tax?.code ?? null,
        taxKind: tax?.kind ?? null,
        taxAppliesTo: tax?.appliesTo ?? null,
        taxRate: tax?.rate ?? null,
        accountUsualKind: usual?.kind ?? null,
        accountUsualRate: usual?.rate ?? null,
        net: toCents(String(line.net)),
        tax: toCents(String(line.tax)),
      });
    }
    items.push(
      ...attributeSettlement({
        entryId: settlement.entryId,
        entryNumber: settlement.entryNumber,
        date: settlement.date,
        description: settlement.description,
        late: settlement.late,
        sign: settlement.sign < 0 ? -1n : 1n,
        allocated: toCents(settlement.allocated),
        lines,
      }),
    );
  }
  return items;
}

/** The change in the GST account over the statement's entries: credits less debits. */
async function gstAccountMovement(tx: Tx, ctx: TenantContext, window: Window): Promise<bigint> {
  const [row] = (await tx.execute(sql`
    select coalesce(sum(l.credit - l.debit), 0)::text as movement
    from ledger_lines l
    join ledger_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
    join ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
    where l.tenant_id = ${ctx.tenantId} and a.system_key = 'gst' and not e.payroll
      and e.source_type is distinct from 'bas_return'
      and ${windowSql(window)}`)) as unknown as { movement: string }[];
  return toCents(row?.movement);
}

/**
 * W1 and W2 from released payslips paid in the window (ADR-097): W1 is gross less salary
 * sacrifice, as the ATO requires, so it comes from the payslips rather than the wages account.
 */
async function payrollTotals(tx: Tx, window: Window): Promise<{ gross: bigint; withheld: bigint }> {
  const [row] = (await tx.execute(sql`
    select w1::text as gross, w2::text as withheld
    from app.bas_payroll_totals(
      ${window.from}::date, ${window.to}::date, ${window.lateUntil}::date,
      ${window.since?.toISOString() ?? null}::timestamptz, ${window.asOf.toISOString()}::timestamptz)`)) as unknown as {
    gross: string;
    withheld: string;
  }[];
  return { gross: toCents(row?.gross), withheld: toCents(row?.withheld) };
}

/**
 * The taxed lines of any date range, on either basis, exactly as a statement counts them: the
 * GST detail report (ADR-096) uses this so it can never disagree with the BAS.
 */
export async function taxItemsBetween(
  tx: Tx,
  ctx: TenantContext,
  from: string,
  to: string,
  basis: GstBasis,
): Promise<{ items: BasItem[]; gstAccountMovement: bigint | null }> {
  const window: Window = { from, to, asOf: new Date(), since: null, lateUntil: null };
  if (basis === 'accrual') {
    const [items, movement] = [
      await accrualItems(tx, ctx, window),
      await gstAccountMovement(tx, ctx, window),
    ];
    return { items, gstAccountMovement: movement };
  }
  const accountRows = (await tx.execute(sql`
    select id, code, name, type, default_tax_code_id as "defaultTaxCodeId"
    from ledger_accounts where tenant_id = ${ctx.tenantId}`)) as unknown as AccountInfo[];
  const taxRows = (await tx.execute(sql`
    select id, code, kind, applies_to as "appliesTo", rate::text as rate
    from ledger_tax_codes where tenant_id = ${ctx.tenantId}`)) as unknown as TaxInfo[];
  const items = await cashItems(
    tx,
    ctx,
    window,
    new Map(accountRows.map((row) => [row.id, row])),
    new Map(taxRows.map((row) => [row.id, row])),
  );
  return { items, gstAccountMovement: null };
}

export type BasStatementItem = {
  entryId: string;
  entryNumber: number;
  date: string;
  description: string;
  late: boolean;
  accountCode: string;
  accountName: string;
  taxCode: string | null;
  labels: GLabel[];
  /** Including GST, on its own side. */
  gross: string;
  gst: string;
};

export type BasStatement = {
  period: { key: string; label: string; start: string; end: string; dueDate: string };
  /** What this statement carries (ADR-101). */
  statement: Pick<
    Statement,
    'form' | 'frequency' | 'gst' | 'withholdingFrom' | 'instalments' | 'fbt'
  >;
  settings: BasSettingsView;
  basis: GstBasis;
  reportingMethod: ReportingMethod;
  currency: string;
  /** The saved draft or lodged statement, if there is one. */
  saved: {
    id: string;
    status: 'draft' | 'lodged';
    notes: string | null;
    manual: Partial<Record<keyof BasManualValues, string | null>>;
    lodgedOn: string | null;
    lodgedAt: Date | null;
    lodgedByName: string | null;
    atoReference: string | null;
    atoDocumentId: string | null;
    settlementEntryId: string | null;
  } | null;
  /** What each label comes to: the stored figures for a lodged statement. */
  labels: Record<BasLabel, string>;
  /** For a lodged statement: whether working it out again gives the same labels. */
  recomputedDiffers: boolean;
  netPayable: string;
  exact: { gstOnSales: string; gstOnPurchases: string; salesNet: string };
  checks: BasCheck[];
  items: BasStatementItem[];
  itemsTruncated: boolean;
  payrollVisible: boolean;
  late: { since: Date; until: string } | null;
  /** Lodged statements voided for this period, for the record. */
  voided: { id: string; lodgedOn: string | null; voidedAt: Date; reason: string | null }[];
  previousUnlodged: boolean;
  /** Everything needed to lodge (not sent to the browser as numbers). */
  result: BasResult;
};

const ITEM_LIMIT = 3000;

/**
 * The statement a period key names under the business's current settings, for starting or
 * lodging a draft; null when the period is not one of its statements.
 */
export async function scheduledStatement(
  tx: Tx,
  ctx: TenantContext,
  key: string,
): Promise<{ statement: Statement; settings: BasSettingsView } | null> {
  const range = parsePeriodKey(key);
  if (!range) return null;
  const basics = await readBasics(tx, ctx);
  if (!basics) return null;
  const settings = await readSettings(tx, ctx);
  const statement = statementFor(
    range.start,
    range.end,
    scheduleOf(settings),
    basics.financialYearStartMonth,
    { agent: settings.lodgesThroughAgent },
  );
  if (!statement || range.end < basics.startDate) return null;
  return { statement, settings };
}

/** A lodged statement as it was lodged, whatever the settings say now. */
function lodgedStatement(row: ReturnRow, financialYearStartMonth: number): Statement {
  const period = periodContaining(row.periodStart, row.frequency, financialYearStartMonth);
  return {
    ...period,
    key: periodKey(row.periodStart, row.periodEnd),
    start: row.periodStart,
    end: row.periodEnd,
    dueDate: row.dueDate ?? period.dueDate,
    form: row.form,
    gst: row.form === 'bas',
    withholdingFrom: row.withholdingFrom,
    instalments: row.includesInstalments,
    fbt: row.includesFbt,
  };
}

/**
 * Works out one statement inside a transaction: the page shows it, and lodging records exactly
 * what this returns, in the same transaction that locks the period.
 */
export async function buildStatement(
  tx: Tx,
  ctx: TenantContext,
  key: string,
): Promise<BasStatement | null> {
  const range = parsePeriodKey(key);
  if (!range) return null;
  const basics = await readBasics(tx, ctx);
  if (!basics) return null;
  const settings = await readSettings(tx, ctx);

  const all = (await tx.execute(sql`
    select ${RETURN_COLUMNS}
    from bas_returns r left join users u on u.id = r.lodged_by
    where r.tenant_id = ${ctx.tenantId}
      and r.period_start = ${range.start}::date and r.period_end = ${range.end}::date
    order by r.created_at`)) as unknown as ReturnRow[];
  for (const row of all) {
    row.lodgedAt = asDate(row.lodgedAt);
    row.voidedAt = asDate(row.voidedAt);
  }
  const saved = all.find((row) => !row.voidedAt) ?? null;
  const lodged = saved?.status === 'lodged' ? saved : null;

  // The statement as the business's settings make it; a lodged one keeps what it was lodged as,
  // so a change of settings never rewrites history (ADR-101).
  const statement = lodged
    ? lodgedStatement(lodged, basics.financialYearStartMonth)
    : statementFor(range.start, range.end, scheduleOf(settings), basics.financialYearStartMonth, {
        agent: settings.lodgesThroughAgent,
      });
  if (!statement) return null;
  if (range.end < basics.startDate) return null;

  // Late entries belong to the statement straight after the lodged one they were dated in: for
  // GST, the BAS before; for withholding, whichever statement last carried it.
  const [previousGst] = statement.gst
    ? ((await tx.execute(sql`
        select r.period_end::text as "periodEnd", r.lodged_at as "lodgedAt"
        from bas_returns r
        where r.tenant_id = ${ctx.tenantId} and r.status = 'lodged' and r.voided_at is null
          and r.form = 'bas' and r.period_end < ${range.start}::date
        order by r.period_end desc limit 1`)) as unknown as { periodEnd: string; lodgedAt: Date }[])
    : [];
  const [previousWithholding] = statement.withholdingFrom
    ? ((await tx.execute(sql`
        select r.period_end::text as "periodEnd", r.lodged_at as "lodgedAt"
        from bas_returns r
        where r.tenant_id = ${ctx.tenantId} and r.status = 'lodged' and r.voided_at is null
          and r.withholding_from is not null
          and r.period_end < ${statement.withholdingFrom}::date
        order by r.period_end desc limit 1`)) as unknown as { periodEnd: string; lodgedAt: Date }[])
    : [];
  const asOf = lodged?.lodgedAt ?? new Date();
  const windowAfter = (
    from: string,
    previous: { periodEnd: string; lodgedAt: Date } | undefined,
  ): Window => {
    const follows = previous !== undefined && addDays(previous.periodEnd, 1) === from;
    return {
      from,
      to: range.end,
      asOf,
      since: follows ? asDate(previous.lodgedAt) : null,
      lateUntil: follows ? previous.periodEnd : null,
    };
  };
  const window = windowAfter(range.start, previousGst);
  const withholdingWindow = statement.withholdingFrom
    ? windowAfter(statement.withholdingFrom, previousWithholding)
    : null;
  const basis = lodged?.basis ?? settings.gstBasis;
  const reportingMethod = lodged?.reportingMethod ?? settings.reportingMethod;
  const payrollVisible = hasPermission(ctx, 'books.view_payroll');

  const accountRows = (await tx.execute(sql`
    select id, code, name, type, default_tax_code_id as "defaultTaxCodeId"
    from ledger_accounts where tenant_id = ${ctx.tenantId}`)) as unknown as AccountInfo[];
  const taxRows = (await tx.execute(sql`
    select id, code, kind, applies_to as "appliesTo", rate::text as rate
    from ledger_tax_codes where tenant_id = ${ctx.tenantId}`)) as unknown as TaxInfo[];
  const accounts = new Map(accountRows.map((row) => [row.id, row]));
  const taxCodes = new Map(taxRows.map((row) => [row.id, row]));

  const items = !statement.gst
    ? []
    : basis === 'cash'
      ? await cashItems(tx, ctx, window, accounts, taxCodes)
      : await accrualItems(tx, ctx, window);
  const movement =
    statement.gst && basis === 'accrual' ? await gstAccountMovement(tx, ctx, window) : null;
  const withholds = settings.paygWithholding && withholdingWindow !== null;
  const payroll =
    withholds && payrollVisible && withholdingWindow
      ? await payrollTotals(tx, withholdingWindow)
      : null;

  const registrations = registrationsOf(settings);
  const manual = manualInputs(saved?.manual ?? null, settings);
  const result = computeBas({
    items,
    payroll,
    manual: statement.instalments ? manual : { ...manual, instalmentOption: 'none' },
    registrations: {
      gst: statement.gst && registrations.gst,
      paygWithholding: withholds,
      fuelTaxCredits: statement.gst && registrations.fuelTaxCredits,
      wineEqualisationTax: statement.gst && registrations.wineEqualisationTax,
      luxuryCarTax: statement.gst && registrations.luxuryCarTax,
      fbtInstalments: statement.fbt && registrations.fbtInstalments,
    },
    basis,
    gstAccountMovement: movement,
  });

  const computed = labelsToStrings(result.labels);
  let labels = computed;
  let recomputedDiffers = false;
  if (lodged?.labels) {
    labels = { ...computed, ...lodged.labels } as Record<BasLabel, string>;
    recomputedDiffers = Object.entries(lodged.labels).some(
      ([label, value]) => computed[label as BasLabel] !== value,
    );
  }
  if (!payrollVisible) {
    for (const label of ['W1', 'W2', 'W5', '4'] as const) labels[label] = '';
  }

  const lateWindow = statement.gst ? window : withholdingWindow;
  const previousLodged = statement.gst ? previousGst : previousWithholding;
  const previousUnlodged =
    !lodged && previousLodged !== undefined && lateWindow !== null && lateWindow.since === null;

  return {
    period: {
      key: statement.key,
      label: statement.label,
      start: statement.start,
      end: statement.end,
      dueDate: lodged?.dueDate ?? statement.dueDate,
    },
    statement: {
      form: statement.form,
      frequency: statement.frequency,
      gst: statement.gst,
      withholdingFrom: statement.withholdingFrom,
      instalments: statement.instalments,
      fbt: statement.fbt,
    },
    settings,
    basis,
    reportingMethod,
    currency: basics.currency,
    saved: saved
      ? {
          id: saved.id,
          status: saved.status,
          notes: saved.notes,
          manual: saved.manual ?? {},
          lodgedOn: saved.lodgedOn,
          lodgedAt: saved.lodgedAt,
          lodgedByName: saved.lodgedByName,
          atoReference: saved.atoReference,
          atoDocumentId: saved.atoDocumentId,
          settlementEntryId: saved.settlementEntryId,
        }
      : null,
    labels,
    recomputedDiffers,
    netPayable: lodged?.netPayable
      ? String(Math.trunc(Number(lodged.netPayable)))
      : result.netPayable.toString(),
    exact: {
      gstOnSales: formatCents(result.exact.gstOnSales),
      gstOnPurchases: formatCents(result.exact.gstOnPurchases),
      salesNet: formatCents(result.exact.salesNet),
    },
    checks: result.checks,
    items: result.items
      .filter((item) => item.labels.some((label) => label !== 'excluded'))
      .slice(0, ITEM_LIMIT)
      .map((item) => ({
        entryId: item.entryId,
        entryNumber: item.entryNumber,
        date: item.date,
        description: item.description,
        late: item.late,
        accountCode: item.accountCode,
        accountName: item.accountName,
        taxCode: item.taxCode,
        labels: item.labels,
        gross: formatCents(item.gross),
        gst: formatCents(item.gst),
      })),
    itemsTruncated: result.items.length > ITEM_LIMIT,
    payrollVisible,
    late:
      lateWindow?.since && lateWindow.lateUntil
        ? { since: lateWindow.since, until: lateWindow.lateUntil }
        : null,
    voided: all
      .filter((row) => row.voidedAt)
      .map((row) => ({
        id: row.id,
        lodgedOn: row.lodgedOn,
        voidedAt: row.voidedAt as Date,
        reason: row.voidReason,
      })),
    previousUnlodged,
    result,
  };
}

export async function getBasStatement(
  ctx: TenantContext,
  key: string,
): Promise<Omit<BasStatement, 'result'> | null> {
  requirePermission(ctx, 'books.view');
  const statement = await withRls(ctx, (tx) => buildStatement(tx, ctx, key));
  if (!statement) return null;
  // The exact amounts stay on the server: bigint does not cross to the browser.
  const view: Partial<BasStatement> = { ...statement };
  delete view.result;
  return view as Omit<BasStatement, 'result'>;
}

/** Lodged statements' label 9, for comparing periods (MeroAI and the overview). */
export async function recentLodgements(
  ctx: TenantContext,
  limit = 4,
): Promise<{ periodStart: string; periodEnd: string; labels: Record<string, string> }[]> {
  requirePermission(ctx, 'books.view');
  return (await withRls(ctx, (tx) =>
    tx.execute(sql`
      select period_start::text as "periodStart", period_end::text as "periodEnd", labels
      from bas_returns
      where tenant_id = ${ctx.tenantId} and status = 'lodged' and voided_at is null
      order by period_end desc limit ${limit}`),
  )) as unknown as { periodStart: string; periodEnd: string; labels: Record<string, string> }[];
}

export function assertStatement<T>(statement: T | null): T {
  if (!statement) throw new AppError('NOT_FOUND', 'That statement period was not found.');
  return statement;
}
