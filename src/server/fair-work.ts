import 'server-only';

import { z } from 'zod';

import { AppError } from '@/lib/errors';
import {
  baseRates,
  buildRateSchedule,
  EMPLOYEE_KIND_LABEL,
  employeeKindOf,
  type AwardEmployeeKind,
  type AwardEmployment,
  type AwardRateSchedule,
} from '@/modules/hiring/award-rates';
import {
  listFullCopies,
  markChecked,
  readStored,
  replaceAward,
  store,
  type AwardDataKey,
} from '@/server/award-store';
import { serverEnv } from '@/server/env';

/**
 * Read-only client for the Fair Work Commission's Modern Awards Pay Database API
 * (https://api.fwc.gov.au, key from the Commission's developer portal). It is the source for
 * award names, classifications and their minimum rates, so those figures are never typed from
 * memory or hard-coded here: award rates change at least every July.
 *
 * The response shapes below follow the Commission's published data dictionary. Fields are parsed
 * leniently, because a missing optional field must not stop someone being hired.
 *
 * Every answer is kept (ADR-140). A copy confirmed in the last day is used as it is; an older one
 * is read again first, and still used when the Commission's service does not answer.
 */
const BASE_URL = 'https://api.fwc.gov.au/api/v1/awards';
const MAX_PAGES = 60;
const PAGES_AT_ONCE = 10;
const DAY_MS = 86_400_000;

const page = <T extends z.ZodType>(row: T) =>
  z.object({
    results: z.array(row).default([]),
    _meta: z
      .object({ has_more_results: z.boolean().optional(), page_count: z.number().optional() })
      .loose()
      .optional(),
  });

const awardRow = z
  .object({
    code: z.string(),
    name: z.string(),
    published_year: z.number().nullish(),
    award_operative_to: z.string().nullish(),
    last_modified_datetime: z.string().nullish(),
  })
  .loose();

const payRateRow = z
  .object({
    classification_fixed_id: z.number().nullish(),
    base_pay_rate_id: z.string().nullish(),
    classification: z.string().nullish(),
    parent_classification_name: z.string().nullish(),
    classification_level: z.number().nullish(),
    employee_rate_type_code: z.string().nullish(),
    base_rate: z.number().nullish(),
    base_rate_type: z.string().nullish(),
    calculated_rate: z.number().nullish(),
    calculated_rate_type: z.string().nullish(),
    operative_from: z.string().nullish(),
    operative_to: z.string().nullish(),
  })
  .loose();

const penaltyRow = z
  .object({
    clause_description: z.string().nullish(),
    penalty_description: z.string().nullish(),
    rate: z.number().nullish(),
    penalty_calculated_value: z.number().nullish(),
    base_pay_rate_id: z.string().nullish(),
    operative_from: z.string().nullish(),
    operative_to: z.string().nullish(),
  })
  .loose();

const allowanceRow = z
  .object({
    allowance: z.string().nullish(),
    allowance_amount: z.number().nullish(),
    payment_frequency: z.string().nullish(),
    clauses: z.string().nullish(),
    operative_from: z.string().nullish(),
    operative_to: z.string().nullish(),
  })
  .loose();

/**
 * The database keeps every past version of a row; only the one in force on the day is wanted. A row
 * that did not change is published again each year with the same dates, so of the rows in force
 * only the latest year's edition is kept.
 */
const today = () => new Date().toISOString().slice(0, 10);
const inForce = <
  T extends {
    operative_from?: string | null;
    operative_to?: string | null;
    published_year?: unknown;
  },
>(
  rows: T[],
  day: string = today(),
): T[] => {
  const current = rows.filter(
    (row) =>
      (!row.operative_to || row.operative_to.slice(0, 10) >= day) &&
      (!row.operative_from || row.operative_from.slice(0, 10) <= day),
  );
  const year = (row: T) => (typeof row.published_year === 'number' ? row.published_year : 0);
  const latest = Math.max(0, ...current.map(year));
  return current.filter((row) => year(row) === latest);
};

export type AwardOption = { code: string; name: string };
export type ClassificationOption = {
  ref: string;
  label: string;
  kind: AwardEmployeeKind;
  /** The hourly base rate as published or worked out, to tell apart rows with the same name. */
  hourly: string | null;
};

export function isFairWorkConfigured(): boolean {
  return Boolean(serverEnv().FWC_API_KEY);
}

async function getPage<T extends z.ZodType>(
  path: string,
  params: Record<string, string>,
  row: T,
  pageNumber: number,
) {
  const apiKey = serverEnv().FWC_API_KEY;
  if (!apiKey) {
    throw new AppError('INTERNAL', 'The Fair Work pay database is not connected to this system.');
  }
  const url = new URL(`${BASE_URL}${path}`);
  for (const [name, value] of Object.entries({
    ...params,
    limit: '100',
    page: String(pageNumber),
  })) {
    url.searchParams.set(name, value);
  }
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'Ocp-Apim-Subscription-Key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(12_000),
      // Our own copy is the cache, and it knows when it was checked.
      cache: 'no-store',
    });
  } catch {
    throw new AppError('INTERNAL', 'The Fair Work pay database did not respond. Try again.');
  }
  if (response.status === 404) return { rows: [], pages: 1 };
  if (!response.ok) {
    console.error('[fair-work] request refused', { status: response.status });
    throw new AppError('INTERNAL', 'The Fair Work pay database refused the request.');
  }
  const parsed = page(row).safeParse(await response.json().catch(() => null));
  if (!parsed.success) {
    console.error('[fair-work] unexpected response shape');
    throw new AppError('INTERNAL', 'The Fair Work pay database sent an answer we could not read.');
  }
  return {
    rows: parsed.data.results as z.infer<T>[],
    pages:
      parsed.data._meta?.page_count ??
      (parsed.data._meta?.has_more_results ? Number.POSITIVE_INFINITY : 1),
  };
}

/** Every page of a list. The first says how many there are; the rest are read a few at a time. */
async function fetchAll<T extends z.ZodType>(
  path: string,
  params: Record<string, string>,
  row: T,
  maxPages = MAX_PAGES,
): Promise<z.infer<T>[]> {
  const first = await getPage(path, params, row, 1);
  // Stopping short would silently drop current rates, which is worse than failing.
  if (first.pages > maxPages) {
    throw new AppError('INTERNAL', 'The Fair Work pay database returned more than we could read.');
  }
  const rows = [...first.rows];
  for (let next = 2; next <= first.pages; next += PAGES_AT_ONCE) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(PAGES_AT_ONCE, first.pages - next + 1) }, (_, index) =>
        getPage(path, params, row, next + index),
      ),
    );
    rows.push(...batch.flatMap((each) => each.rows));
  }
  return rows;
}

/** The fields used here, from rows that still apply or will. Past rates are never offered. */
function worthKeeping(
  rows: Record<string, unknown>[],
  shape: z.ZodObject,
): Record<string, unknown>[] {
  const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
  const fields = [...Object.keys(shape.shape), 'published_year'];
  return rows
    .filter((row) => {
      const ends = row.operative_to;
      return typeof ends !== 'string' || ends.slice(0, 10) >= yesterday;
    })
    .map((row) =>
      Object.fromEntries(
        fields.flatMap((field) =>
          row[field] === undefined || row[field] === null ? [] : [[field, row[field]]],
        ),
      ),
    );
}

/** After a failed read the saved copy is used for a minute, so one outage is not waited out per row. */
let quietUntil = 0;

type Reading<T> = { rows: T[]; checkedAt: Date };

async function get<T extends z.ZodObject>(
  key: AwardDataKey,
  path: string,
  params: Record<string, string>,
  row: T,
): Promise<Reading<z.infer<T>>> {
  const saved = await readStored(key);
  const fromSaved = (): Reading<z.infer<T>> | null => {
    const parsed = saved && z.array(row).safeParse(saved.rows);
    return parsed?.success ? { rows: parsed.data, checkedAt: saved!.checkedAt } : null;
  };
  if (saved && (Date.now() - saved.checkedAt.getTime() < DAY_MS || Date.now() < quietUntil)) {
    const reading = fromSaved();
    if (reading) return reading;
  }
  try {
    const rows = worthKeeping(await fetchAll(path, params, row), row);
    // An award that had rates does not lose them all: an empty answer is a fault at their end.
    if (rows.length === 0 && saved && saved.rows.length > 0) {
      throw new AppError('INTERNAL', 'The Fair Work pay database sent an empty answer.');
    }
    await store([{ ...key, rows }]);
    return { rows: z.array(row).parse(rows), checkedAt: new Date() };
  } catch (cause) {
    const reading = fromSaved();
    if (!reading) throw cause;
    quietUntil = Date.now() + 60_000;
    console.warn('[fair-work] using the saved copy', { award: key.awardCode, kind: key.kind });
    return reading;
  }
}

const listAwards = () => get({ awardCode: '', kind: 'awards' }, '', {}, awardRow);
const readPayRates = (code: string) =>
  get(
    { awardCode: code, kind: 'pay_rates' },
    `/${encodeURIComponent(code)}/pay-rates`,
    {},
    payRateRow,
  );
const readPenalties = (code: string, basePayRateId: string) =>
  get(
    { awardCode: code, kind: 'penalties', itemKey: basePayRateId },
    `/${encodeURIComponent(code)}/penalties`,
    { base_pay_rate_Id: basePayRateId },
    penaltyRow,
  );
const readAllowances = (code: string, which: 'wage' | 'expense') =>
  get(
    { awardCode: code, kind: `${which}_allowances` },
    `/${encodeURIComponent(code)}/${which}-allowances`,
    {},
    allowanceRow,
  );

/** Current awards whose name contains `name`. Each award appears once, however many versions. */
export async function searchAwards(name: string): Promise<AwardOption[]> {
  const wanted = name.trim().toLowerCase();
  const rows = (await listAwards()).rows.filter(
    (row) => row.name.toLowerCase().includes(wanted) || row.code.toLowerCase() === wanted,
  );
  const current = new Map<string, AwardOption>();
  for (const row of rows) {
    if (row.award_operative_to) continue;
    current.set(row.code, { code: row.code, name: row.name });
  }
  return [...current.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 25);
}

/** The later of today and the day asked about: past rates are never offered. */
const rateDay = (on?: string | null) => (on && on > today() ? on : today());

/**
 * The classifications that carry a rate on a day, read from the pay-rate rows so each one says
 * who it is for: an adult, a junior of a given age, or an apprentice in a given year.
 */
export async function listClassifications(
  awardCode: string,
  on?: string | null,
): Promise<ClassificationOption[]> {
  const rows = inForce((await readPayRates(awardCode)).rows, rateDay(on));
  const seen = new Map<string, ClassificationOption & { level: number }>();
  for (const row of rows) {
    if (!row.classification_fixed_id || !row.base_rate) continue;
    // Awards put the level in either field and the job titles in the other; lead with the
    // shorter one so the level reads first. A bare number in the parent field is an internal code.
    const parts = [
      ...new Set(
        [row.parent_classification_name, row.classification].flatMap((part) =>
          part && !/^\d+$/.test(part.trim()) ? [part.trim()] : [],
        ),
      ),
    ].sort((a, b) => a.length - b.length);
    if (parts.length === 0) continue;
    const kind = employeeKindOf(row.employee_rate_type_code);
    // Some awards publish a level twice: bare, and with the allowances paid for all purposes.
    const allPurpose = /^ordinary hourly$/i.test(row.base_rate_type?.trim() ?? '');
    seen.set(String(row.classification_fixed_id), {
      ref: String(row.classification_fixed_id),
      label: `${EMPLOYEE_KIND_LABEL[kind]}: ${parts.join(' — ')}${
        allPurpose ? ' (with all-purpose allowances)' : ''
      }`,
      level: row.classification_level ?? 0,
      kind,
      hourly: baseRates(row, awardCode).hourly,
    });
  }
  return [...seen.values()]
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) ||
        a.level - b.level ||
        a.label.localeCompare(b.label, undefined, { numeric: true }),
    )
    .map(({ ref, label, kind, hourly }) => ({ ref, label, kind, hourly }));
}

async function currentPayRate(awardCode: string, classificationRef: string, day: string) {
  const { rows, checkedAt } = await readPayRates(awardCode);
  // Narrowed first, so a year is judged against this classification's own rows.
  const own = rows.filter((row) => String(row.classification_fixed_id) === classificationRef);
  const [payRate] = inForce(own, day)
    .filter((row) => row.base_rate)
    .sort((a, b) => (b.operative_from ?? '').localeCompare(a.operative_from ?? ''));
  return payRate ? { payRate, checkedAt } : null;
}

/**
 * Everything the Commission publishes for one classification and one kind of employment: the
 * minimum for an ordinary hour (with the casual loading for a casual), the penalty and overtime
 * rates in dollars, and the award's allowances. Null when the classification has no current rate.
 */
export async function getAwardRates(
  awardCode: string,
  classificationRef: string,
  employment: AwardEmployment,
  /** The day the rates are for, such as a start date; never earlier than today. */
  on?: string | null,
): Promise<AwardRateSchedule | null> {
  const day = rateDay(on);
  const found = await currentPayRate(awardCode, classificationRef, day);
  if (!found) return null;
  const { payRate, checkedAt } = found;
  const [penalties, wage, expense] = await Promise.all([
    payRate.base_pay_rate_id
      ? readPenalties(awardCode, payRate.base_pay_rate_id)
      : Promise.resolve({ rows: [], checkedAt }),
    readAllowances(awardCode, 'wage'),
    readAllowances(awardCode, 'expense'),
  ]);
  // The rates are only as current as the oldest part of them.
  const oldest = [checkedAt, penalties.checkedAt, wage.checkedAt, expense.checkedAt].sort(
    (a, b) => a.getTime() - b.getTime(),
  )[0]!;
  return buildRateSchedule({
    awardCode,
    classificationRef,
    employment,
    payRate,
    penalties: inForce(penalties.rows, day),
    allowances: [...inForce(wage.rows, day), ...inForce(expense.rows, day)],
    today: oldest.toISOString().slice(0, 10),
  });
}

/** The day our copy of an award was last read from, or confirmed by, the pay database. */
export async function awardCheckedOn(awardCode: string): Promise<string | null> {
  const saved = await readStored({ awardCode, kind: 'pay_rates' });
  return saved ? saved.checkedAt.toISOString().slice(0, 10) : null;
}

/** Large awards list over 20,000 penalty rates, so a full copy may read more pages than a lookup. */
const COPY_MAX_PAGES = 400;
/** A full copy is taken again this often even when the Commission reports no change. */
const COPY_AGAIN_MS = 14 * DAY_MS;

async function copyAward(code: string, modified: string): Promise<void> {
  const path = `/${encodeURIComponent(code)}`;
  const payRates = await fetchAll(`${path}/pay-rates`, {}, payRateRow, COPY_MAX_PAGES);
  const penalties = await fetchAll(`${path}/penalties`, {}, penaltyRow, COPY_MAX_PAGES);
  const wage = await fetchAll(`${path}/wage-allowances`, {}, allowanceRow, COPY_MAX_PAGES);
  const expense = await fetchAll(`${path}/expense-allowances`, {}, allowanceRow, COPY_MAX_PAGES);
  const rates = worthKeeping(payRates, payRateRow);
  if (rates.length === 0) {
    throw new AppError('INTERNAL', 'The Fair Work pay database sent no rates for an award.');
  }
  // One entry for every rate id, so "no penalty rates" is known too and never looked up again.
  const byRate = new Map<string, Record<string, unknown>[]>(
    rates.flatMap((row) => (row.base_pay_rate_id ? [[String(row.base_pay_rate_id), []]] : [])),
  );
  for (const row of worthKeeping(penalties, penaltyRow)) {
    if (row.base_pay_rate_id) byRate.get(String(row.base_pay_rate_id))?.push(row);
  }
  await replaceAward(code, [
    { awardCode: code, kind: 'pay_rates', rows: rates },
    { awardCode: code, kind: 'wage_allowances', rows: worthKeeping(wage, allowanceRow) },
    { awardCode: code, kind: 'expense_allowances', rows: worthKeeping(expense, allowanceRow) },
    ...[...byRate].map(([itemKey, rows]) => ({
      awardCode: code,
      kind: 'penalties' as const,
      itemKey,
      rows,
    })),
    { awardCode: code, kind: 'full_copy', rows: [{ modified }] },
  ]);
}

export type AwardCopyResult = {
  awards: number;
  copied: number;
  unchanged: number;
  /** Awards still to be copied when the time ran out; the next run carries on with them. */
  waiting: number;
  failed: string[];
};

/**
 * Keeps our copy of every current award up to date. The Commission's list says when each award
 * last changed, so an unchanged one costs nothing. Awards in use come first, then new and changed
 * ones, then the oldest copies, until the time runs out.
 */
export async function refreshAwardCopies(options: {
  deadlineMs: number;
  inUse: string[];
}): Promise<AwardCopyResult> {
  const until = Date.now() + options.deadlineMs;
  const listed = worthKeeping(await fetchAll('', {}, awardRow), awardRow);
  if (listed.length === 0) {
    throw new AppError('INTERNAL', 'The Fair Work pay database sent no awards.');
  }
  await store([{ awardCode: '', kind: 'awards', rows: listed }]);
  const current = new Map<string, string>();
  for (const row of z.array(awardRow).parse(listed)) {
    if (row.award_operative_to) continue;
    const modified = row.last_modified_datetime ?? '';
    if (modified >= (current.get(row.code) ?? '')) current.set(row.code, modified);
  }

  const copies = await listFullCopies();
  const inUse = new Set(options.inUse);
  const due: string[] = [];
  const result: AwardCopyResult = {
    awards: current.size,
    copied: 0,
    unchanged: 0,
    waiting: 0,
    failed: [],
  };
  for (const [code, modified] of current) {
    const copy = copies.get(code);
    if (copy && copy.modified === modified) {
      await markChecked(code);
      if (Date.now() - copy.at.getTime() < COPY_AGAIN_MS) {
        result.unchanged += 1;
        continue;
      }
    }
    due.push(code);
  }
  const rank = (code: string) => {
    const copy = copies.get(code);
    const stale = !copy || copy.modified !== current.get(code);
    return (inUse.has(code) ? 0 : 2) + (stale ? 0 : 1);
  };
  due.sort(
    (a, b) =>
      rank(a) - rank(b) || (copies.get(a)?.at.getTime() ?? 0) - (copies.get(b)?.at.getTime() ?? 0),
  );
  for (const [index, code] of due.entries()) {
    if (Date.now() > until || result.failed.length >= 3) {
      result.waiting = due.length - index;
      break;
    }
    try {
      await copyAward(code, current.get(code) ?? '');
      result.copied += 1;
    } catch (cause) {
      result.failed.push(code);
      console.error('[fair-work] award not copied', {
        award: code,
        name: cause instanceof Error ? cause.name : typeof cause,
      });
    }
  }
  return result;
}
