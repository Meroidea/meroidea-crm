/**
 * Ageing and the Statement of Cash Flows (ADR-096). Pure: no database, no clock, so every rule is
 * tested on its own (tests/unit/statements.test.ts). Amounts are whole cents in `bigint`.
 */
import { formatCents, toCents } from './money';
import type { AccountSubtype, AccountType } from './packs';

// ---------------------------------------------------------------------------------------------
// Ageing: what is owed, by how long it is overdue

export const AGEING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export const AGEING_LABELS: Record<AgeingBucket, string> = {
  current: 'Current',
  d1_30: '1–30 days',
  d31_60: '31–60 days',
  d61_90: '61–90 days',
  over_90: 'Over 90 days',
};

/** Whole days from one calendar date to another (UTC, so no daylight saving step). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * The bucket for a document on a day. By due date (the default, as most tools do): not yet due
 * is current, and the days count from the due date. By document date: the days count from the
 * invoice or bill date, and 0–30 days is current.
 */
export function ageingBucket(
  asAt: string,
  documentDate: string,
  dueDate: string,
  by: 'due' | 'date',
): AgeingBucket {
  const days = by === 'due' ? daysBetween(dueDate, asAt) : daysBetween(documentDate, asAt) - 30;
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'over_90';
}

export type AgedDocument = {
  id: string;
  reference: string;
  contact: string;
  date: string;
  dueDate: string;
  total: string;
  /** Paid and credited up to the day; what is left is the balance. */
  settled: string;
  balance: string;
};

export type AgedContact = {
  contact: string;
  buckets: Record<AgeingBucket, string>;
  total: string;
  documents: (AgedDocument & { bucket: AgeingBucket; daysOverdue: number })[];
};

export type AgedReport = {
  asAt: string;
  by: 'due' | 'date';
  contacts: AgedContact[];
  totals: Record<AgeingBucket, string>;
  total: string;
};

const emptyBuckets = (): Record<AgeingBucket, bigint> => ({
  current: 0n,
  d1_30: 0n,
  d31_60: 0n,
  d61_90: 0n,
  over_90: 0n,
});

const asText = (buckets: Record<AgeingBucket, bigint>) =>
  Object.fromEntries(
    AGEING_BUCKETS.map((bucket) => [bucket, formatCents(buckets[bucket])]),
  ) as Record<AgeingBucket, string>;

/** Groups what is owed by customer or supplier, oldest first, into the ageing buckets. */
export function ageDocuments(
  documents: AgedDocument[],
  asAt: string,
  by: 'due' | 'date' = 'due',
): AgedReport {
  const contacts = new Map<
    string,
    { buckets: Record<AgeingBucket, bigint>; docs: AgedContact['documents'] }
  >();
  const totals = emptyBuckets();
  for (const document of documents) {
    const balance = toCents(document.balance);
    if (balance === 0n) continue;
    const bucket = ageingBucket(asAt, document.date, document.dueDate, by);
    const key = document.contact.trim() || 'No name';
    let group = contacts.get(key.toLowerCase());
    if (!group) {
      group = { buckets: emptyBuckets(), docs: [] };
      contacts.set(key.toLowerCase(), group);
    }
    group.buckets[bucket] += balance;
    totals[bucket] += balance;
    group.docs.push({
      ...document,
      contact: key,
      bucket,
      daysOverdue: Math.max(0, daysBetween(document.dueDate, asAt)),
    });
  }
  const rows: AgedContact[] = [...contacts.values()].map((group) => ({
    contact: group.docs[0]?.contact ?? 'No name',
    buckets: asText(group.buckets),
    total: formatCents(AGEING_BUCKETS.reduce((sum, bucket) => sum + group.buckets[bucket], 0n)),
    documents: group.docs.sort((a, b) =>
      a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0,
    ),
  }));
  rows.sort((a, b) => a.contact.localeCompare(b.contact, 'en-AU'));
  return {
    asAt,
    by,
    contacts: rows,
    totals: asText(totals),
    total: formatCents(AGEING_BUCKETS.reduce((sum, bucket) => sum + totals[bucket], 0n)),
  };
}

// ---------------------------------------------------------------------------------------------
// The Statement of Cash Flows (direct method, with the reconciliation to profit)

export type Activity = 'operating' | 'investing' | 'financing';

export const CASH_FLOW_LINES = [
  'receipts_from_customers',
  'payments_to_suppliers_and_employees',
  'other_income_received',
  'other_expenses_paid',
  'taxes_paid',
  'gst_on_assets',
  'other_operating',
  'purchase_of_assets',
  'sale_of_assets',
  'other_investing',
  'proceeds_from_borrowings',
  'repayment_of_borrowings',
  'owner_contributions',
  'owner_drawings',
  'other_financing',
] as const;
export type CashFlowLine = (typeof CASH_FLOW_LINES)[number];

export const CASH_FLOW_LINE_INFO: Record<CashFlowLine, { activity: Activity; label: string }> = {
  receipts_from_customers: { activity: 'operating', label: 'Receipts from customers' },
  payments_to_suppliers_and_employees: {
    activity: 'operating',
    label: 'Payments to suppliers and employees',
  },
  other_income_received: { activity: 'operating', label: 'Interest and other income received' },
  other_expenses_paid: { activity: 'operating', label: 'Interest and other costs paid' },
  taxes_paid: { activity: 'operating', label: 'GST, PAYG and income tax paid to the ATO' },
  gst_on_assets: { activity: 'operating', label: 'GST on assets bought or sold' },
  other_operating: { activity: 'operating', label: 'Other operating cash flows' },
  purchase_of_assets: {
    activity: 'investing',
    label: 'Payments for property, plant and equipment',
  },
  sale_of_assets: {
    activity: 'investing',
    label: 'Proceeds from sale of property, plant and equipment',
  },
  other_investing: { activity: 'investing', label: 'Other investing cash flows' },
  proceeds_from_borrowings: { activity: 'financing', label: 'Proceeds from borrowings' },
  repayment_of_borrowings: { activity: 'financing', label: 'Repayment of borrowings' },
  owner_contributions: { activity: 'financing', label: 'Owner contributions' },
  owner_drawings: { activity: 'financing', label: 'Owner drawings' },
  other_financing: { activity: 'financing', label: 'Other financing cash flows' },
};

export type CashAccount = {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  subtype: AccountSubtype;
  isBank: boolean;
  systemKey: string | null;
};

/** One line of an entry, as stored. */
export type FlowLine = {
  entryId: string;
  accountId: string;
  debit: string;
  credit: string;
};

/** Accounts whose movements are operating, investing or financing, when not cash or profit. */
export function activityOfAccount(account: CashAccount): Activity | 'cash' | 'profit' {
  if (account.isBank) return 'cash';
  if (account.type === 'income' || account.type === 'expense') return 'profit';
  if (account.type === 'equity') return 'financing';
  if (account.subtype === 'fixed_asset' || account.subtype === 'non_current_asset')
    return 'investing';
  if (account.subtype === 'non_current_liability') return 'financing';
  return 'operating';
}

const TAX_KEYS = new Set(['ato_clearing', 'payg_instalments']);

/**
 * Which line of the statement a non-cash line's cash belongs to. `flow` is that line's cash
 * effect: positive is money in. GST follows the rest of its entry, so receipts from customers and
 * payments to suppliers are shown including GST (AASB 107); GST on assets bought or sold stays in
 * operating activities, as AASB Interpretation 1031 requires.
 */
export function cashFlowLineFor(
  account: CashAccount,
  flow: bigint,
  entryContext: { hasRevenue: boolean; hasExpense: boolean; hasAssets: boolean },
): CashFlowLine {
  const inflow = flow > 0n;
  if (account.systemKey === 'gst') {
    if (entryContext.hasRevenue) return 'receipts_from_customers';
    if (entryContext.hasExpense) return 'payments_to_suppliers_and_employees';
    if (entryContext.hasAssets) return 'gst_on_assets';
    return 'taxes_paid';
  }
  if (account.systemKey && TAX_KEYS.has(account.systemKey)) return 'taxes_paid';
  if (account.systemKey === 'accounts_receivable') return 'receipts_from_customers';
  if (
    account.systemKey === 'accounts_payable' ||
    account.systemKey === 'wages_payable' ||
    account.systemKey === 'super_payable' ||
    account.systemKey === 'payg_withholding'
  ) {
    return 'payments_to_suppliers_and_employees';
  }
  if (account.type === 'income') {
    return account.subtype === 'other_income' ? 'other_income_received' : 'receipts_from_customers';
  }
  if (account.type === 'expense') {
    return account.subtype === 'other_expense'
      ? 'other_expenses_paid'
      : 'payments_to_suppliers_and_employees';
  }
  const activity = activityOfAccount(account);
  if (activity === 'investing') {
    if (account.subtype !== 'fixed_asset') return 'other_investing';
    return inflow ? 'sale_of_assets' : 'purchase_of_assets';
  }
  if (activity === 'financing') {
    if (account.type === 'equity') {
      if (account.systemKey === 'opening_balances' || account.systemKey === 'retained_earnings') {
        return 'other_financing';
      }
      return inflow ? 'owner_contributions' : 'owner_drawings';
    }
    return inflow ? 'proceeds_from_borrowings' : 'repayment_of_borrowings';
  }
  if (account.subtype === 'current_asset') return 'payments_to_suppliers_and_employees';
  return 'other_operating';
}

export type CashFlowStatement = {
  lines: { line: CashFlowLine; activity: Activity; label: string; amount: string }[];
  operating: string;
  investing: string;
  financing: string;
  netChange: string;
  openingCash: string;
  closingCash: string;
  /** Opening plus the net change equals closing, exactly. */
  balanced: boolean;
  reconciliation: {
    netProfit: string;
    nonCashItems: string;
    workingCapital: {
      accountId: string;
      code: string;
      name: string;
      type: AccountType;
      amount: string;
    }[];
    operating: string;
  };
};

/**
 * The statement from every line of the period's entries (opening balance entries excluded: they
 * set where the period starts, they are not cash that moved in it).
 *
 * In an entry that touches cash, each non-cash line's (credit − debit) is exactly the cash it
 * accounts for, and together they equal the cash movement, by double entry. So every dollar is
 * classified without apportioning.
 *
 * The reconciliation follows from double entry too: operating cash flow = net profit + the
 * change in every operating balance (credit − debit over the period) + the non-cash part of
 * investing and financing accounts (depreciation, assets bought on credit, …).
 */
export function cashFlowStatement(input: {
  accounts: CashAccount[];
  lines: FlowLine[];
  openingCash: bigint;
}): CashFlowStatement {
  const accounts = new Map(input.accounts.map((account) => [account.id, account]));
  const byEntry = new Map<string, FlowLine[]>();
  for (const line of input.lines) {
    const list = byEntry.get(line.entryId);
    if (list) list.push(line);
    else byEntry.set(line.entryId, [line]);
  }

  const totals = new Map<CashFlowLine, bigint>(CASH_FLOW_LINES.map((line) => [line, 0n]));
  let cashChange = 0n;
  let profit = 0n;
  const nonCashInvFin = { value: 0n };
  const operatingBalances = new Map<string, bigint>();

  for (const lines of byEntry.values()) {
    const touchesCash = lines.some((line) => accounts.get(line.accountId)?.isBank);
    const context = { hasRevenue: false, hasExpense: false, hasAssets: false };
    for (const line of lines) {
      const account = accounts.get(line.accountId);
      if (!account) continue;
      if (account.type === 'income' || account.systemKey === 'accounts_receivable')
        context.hasRevenue = true;
      if (
        account.type === 'expense' ||
        account.systemKey === 'accounts_payable' ||
        (account.subtype === 'current_asset' && account.systemKey !== 'accounts_receivable')
      ) {
        context.hasExpense = true;
      }
      if (account.subtype === 'fixed_asset' || account.subtype === 'non_current_asset') {
        context.hasAssets = true;
      }
    }
    for (const line of lines) {
      const account = accounts.get(line.accountId);
      if (!account) continue;
      const net = toCents(line.credit) - toCents(line.debit);
      const activity = activityOfAccount(account);
      if (activity === 'cash') {
        cashChange -= net;
        continue;
      }
      if (activity === 'profit') profit += net;
      if (activity === 'operating') {
        operatingBalances.set(account.id, (operatingBalances.get(account.id) ?? 0n) + net);
      }
      if (touchesCash) {
        const target = cashFlowLineFor(account, net, context);
        totals.set(target, (totals.get(target) ?? 0n) + net);
      } else if (activity === 'investing' || activity === 'financing') {
        nonCashInvFin.value += net;
      }
    }
  }

  const sum = (activity: Activity) =>
    CASH_FLOW_LINES.filter((line) => CASH_FLOW_LINE_INFO[line].activity === activity).reduce(
      (total, line) => total + (totals.get(line) ?? 0n),
      0n,
    );
  const operating = sum('operating');
  const investing = sum('investing');
  const financing = sum('financing');
  const netChange = operating + investing + financing;
  const closing = input.openingCash + cashChange;

  const workingCapital = [...operatingBalances.entries()]
    .filter(([, amount]) => amount !== 0n)
    .map(([id, amount]) => {
      const account = accounts.get(id)!;
      return {
        accountId: id,
        code: account.code,
        name: account.name,
        type: account.type,
        amount: formatCents(amount),
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  return {
    lines: CASH_FLOW_LINES.map((line) => ({
      line,
      activity: CASH_FLOW_LINE_INFO[line].activity,
      label: CASH_FLOW_LINE_INFO[line].label,
      amount: formatCents(totals.get(line) ?? 0n),
    })),
    operating: formatCents(operating),
    investing: formatCents(investing),
    financing: formatCents(financing),
    netChange: formatCents(netChange),
    openingCash: formatCents(input.openingCash),
    closingCash: formatCents(closing),
    balanced: input.openingCash + netChange === closing && netChange === cashChange,
    reconciliation: {
      netProfit: formatCents(profit),
      nonCashItems: formatCents(nonCashInvFin.value),
      workingCapital,
      operating: formatCents(
        profit +
          nonCashInvFin.value +
          [...operatingBalances.values()].reduce((total, amount) => total + amount, 0n),
      ),
    },
  };
}
