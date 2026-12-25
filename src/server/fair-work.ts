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
  dropOldPartPages,
  dropPartPages,
  listFullCopies,
  listPartPages,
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
const DAY_MS = 86_400_000;

/**
 * How hard the Commission's service is asked. It answered 403 to ten pages at once, and publishes
 * no limit, so pages are read a few at a time and a refusal is followed by a wait (ADR-142).
 */
type Pace = {
  atOnce: number;
  /** How long to wait before each new try. */
  waits: number[];
  /** A wait asked for by the service that is longer than this ends the reading instead. */
  longestWait: number;
  /** No new try starts after this moment. */
  until?: number;
  /** Someone watching a form is not kept waiting through a second silence. */
  retrySilence: boolean;
};
const LOOKUP: Pace = { atOnce: 3, waits: [1_000], longestWait: 3_000, retrySilence: false };
const DAILY_WAITS = [5_000, 20_000];

/** The service refused or did not answer, with the reason it gave when it gave one. */
class FairWorkError extends AppError {
  constructor(
    message: string,
    readonly said: string,
    /** It asked us to stay away for longer than this run can wait. */
    readonly stayAway = false,
  ) {
    super('INTERNAL', message);
  }
}

/** What the service wrote with a refusal, as short plain text and never with our key in it. */
async function reasonGiven(response: Response, apiKey: string): Promise<string> {
  const body = (await response.text().catch(() => '')).slice(0, 4_000);
  let text = body;
  try {
    const parsed = z.object({ message: z.string() }).safeParse(JSON.parse(body));
    if (parsed.success) text = parsed.data.message;
  } catch {
    // Not JSON: a gateway page, read as text below.
  }
  return text
    .replaceAll(apiKey, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Retry-After is a number of seconds or a date. */
function waitAskedFor(response: Response): number {
  const header = response.headers.get('retry-after');
  if (!header) return 0;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function getPage<T extends z.ZodType>(
  path: string,
  params: Record<string, string>,
  row: T,
  pageNumber: number,
  pace: Pace,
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
  for (let attempt = 0; ; attempt += 1) {
    const wait = pace.waits[attempt];
    const mayWait = (ms: number) => !pace.until || Date.now() + ms < pace.until;
    let answer: Response | null = null;
    try {
      answer = await fetch(url, {
        headers: { 'Ocp-Apim-Subscription-Key': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
        // Our own copy is the cache, and it knows when it was checked.
        cache: 'no-store',
      });
    } catch {
      if (wait === undefined || !pace.retrySilence || !mayWait(wait)) {
        throw new FairWorkError(
          'The Fair Work pay database did not respond. Try again.',
          'No answer.',
        );
      }
      await sleep(wait);
      continue;
    }
    if (answer.status === 404) return { rows: [], pages: 1 };
    if (answer.ok) {
      response = answer;
      break;
    }
    const reason = await reasonGiven(answer, apiKey);
    const asked = waitAskedFor(answer);
    console.error('[fair-work] request refused', {
      status: answer.status,
      reason,
      retryAfterMs: asked,
      attempt: attempt + 1,
    });
    const passing = answer.status === 403 || answer.status === 429 || answer.status >= 500;
    const pause = Math.max(wait ?? 0, asked);
    if (!passing || wait === undefined || asked > pace.longestWait || !mayWait(pause)) {
      throw new FairWorkError(
        'The Fair Work pay database refused the request.',
        `${answer.status}${reason ? `: ${reason}` : ''}`,
        asked > pace.longestWait,
      );
    }
    await sleep(pause);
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
  pace: Pace = LOOKUP,
): Promise<z.infer<T>[]> {
  const first = await getPage(path, params, row, 1, pace);
  // Stopping short would silently drop current rates, which is worse than failing.
  if (first.pages > MAX_PAGES) {
    throw new AppError('INTERNAL', 'The Fair Work pay database returned more than we could read.');
  }
  const rows = [...first.rows];
  for (let next = 2; next <= first.pages; next += pace.atOnce) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(pace.atOnce, first.pages - next + 1) }, (_, index) =>
        getPage(path, params, row, next + index, pace),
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

/** The time ran out part-way through an award. What was read is kept for the next run. */
class OutOfTime extends Error {}

/**
 * Every row of one list still worth keeping, a page at a time. Each page is saved as it arrives,
 * so a refusal or the end of the run costs only the pages not yet read.
 */
async function copyList(
  code: string,
  list: string,
  row: z.ZodObject,
  modified: string,
  held: Map<string, Record<string, unknown>>,
  pace: Pace,
): Promise<Record<string, unknown>[]> {
  const partPage = z.object({
    pages: z.number(),
    rows: z.array(z.record(z.string(), z.unknown())),
  });
  const read = async (number: number) => {
    const itemKey = `${list}:${number}`;
    const saved = partPage.safeParse(held.get(itemKey));
    if (saved.success) return saved.data;
    if (pace.until && Date.now() > pace.until) throw new OutOfTime();
    const answer = await getPage(`/${encodeURIComponent(code)}/${list}`, {}, row, number, pace);
    if (answer.pages > COPY_MAX_PAGES) {
      throw new AppError(
        'INTERNAL',
        'The Fair Work pay database returned more than we could read.',
      );
    }
    const kept = { pages: answer.pages, rows: worthKeeping(answer.rows, row) };
    await store([{ awardCode: code, kind: 'part_copy', itemKey, rows: [{ modified, ...kept }] }]);
    return kept;
  };
  const first = await read(1);
  const rows = [...first.rows];
  for (let next = 2; next <= first.pages; next += pace.atOnce) {
    // Settled, not raced: a page that did arrive beside a refused one is still saved.
    const batch = await Promise.allSettled(
      Array.from({ length: Math.min(pace.atOnce, first.pages - next + 1) }, (_, index) =>
        read(next + index),
      ),
    );
    for (const each of batch) {
      if (each.status === 'rejected') throw each.reason;
      // The list grew or shrank while it was read, so its pages no longer fit together.
      if (each.value.pages !== first.pages) {
        await dropPartPages(code);
        throw new AppError('INTERNAL', 'The Fair Work pay database changed while it was read.');
      }
      rows.push(...each.value.rows);
    }
  }
  return rows;
}

async function copyAward(code: string, modified: string, pace: Pace): Promise<void> {
  let held = await listPartPages(code);
  if ([...held.values()].some((part) => part.modified !== modified)) {
    await dropPartPages(code);
    held = new Map();
  }
  const list = (name: string, row: z.ZodObject) => copyList(code, name, row, modified, held, pace);
  const payRates = await list('pay-rates', payRateRow);
  const wage = await list('wage-allowances', allowanceRow);
  const expense = await list('expense-allowances', allowanceRow);
  const penalties = await list('penalties', penaltyRow);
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
  /** What the Commission's service said when it last refused. */
  reason: string | null;
};

/**
 * Keeps our copy of every current award up to date. The Commission's list says when each award
 * last changed, so an unchanged one costs nothing. Awards in use come first, then new and changed
 * ones, then the oldest copies, until the time runs out.
 */
export async function refreshAwardCopies(options: {
  deadlineMs: number;
  inUse: string[];
  /** Shorter waits, for a test. */
  waits?: number[];
}): Promise<AwardCopyResult> {
  const until = Date.now() + options.deadlineMs;
  const pace: Pace = {
    atOnce: 2,
    waits: options.waits ?? DAILY_WAITS,
    longestWait: 30_000,
    until,
    retrySilence: true,
  };
  await dropOldPartPages();
  const listed = worthKeeping(await fetchAll('', {}, awardRow, pace), awardRow);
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
    reason: null,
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
      await copyAward(code, current.get(code) ?? '', pace);
      result.copied += 1;
    } catch (cause) {
      if (cause instanceof OutOfTime) {
        result.waiting = due.length - index;
        break;
      }
      result.failed.push(code);
      result.reason = saidBy(cause);
      console.error('[fair-work] award not copied', {
        award: code,
        name: cause instanceof Error ? cause.name : typeof cause,
      });
      if (cause instanceof FairWorkError && cause.stayAway) {
        result.waiting = due.length - index - 1;
        break;
      }
    }
  }
  return result;
}

/** Why a read failed, in words fit for the platform console. */
export function saidBy(cause: unknown): string {
  if (cause instanceof FairWorkError) return cause.said;
  return cause instanceof AppError ? cause.message : 'Something went wrong on our side.';
}
