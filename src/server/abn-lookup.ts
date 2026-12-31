import 'server-only';

import { z } from 'zod';

import type { RegisterMatch, RegisterRecord } from '@/lib/abn';
import { AppError } from '@/lib/errors';
import { serverEnv } from '@/server/env';

/**
 * ABN Lookup: the public view of the Australian Business Register (ADR-152), read through its
 * free JSON service. Needs the GUID the register emails after its web services agreement is
 * accepted: https://abr.business.gov.au/Tools/WebServices
 *
 * Two habits of the service shape this file. Answers are JSONP (`callback({...})`) even when
 * nobody asks for that, so the wrapper is cut off and the rest parsed, never run. And every
 * failure is HTTP 200 with a sentence in `Message`: "No record found" is an answer, and anything
 * else, such as a refused GUID, must never be mistaken for one.
 */

const BASE_URL = 'https://abr.business.gov.au/json/';
const TIMEOUT_MS = 10_000;
const MAX_MATCHES = 10;

const NO_RECORD = /^no records? found/i;
/** Name searches give the status as a code. */
const ACTIVE_CODE = '0000000001';

const text = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || null);
const date = text.transform((value) =>
  value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null,
);

const detailsShape = z.object({
  Abn: z.string().regex(/^\d{11}$/),
  AbnStatus: z.string().min(1),
  AbnStatusEffectiveFrom: date,
  Acn: text,
  AddressPostcode: text,
  AddressState: text,
  BusinessName: z.array(z.string()).nullish(),
  EntityName: text,
  EntityTypeName: text,
  Gst: date,
});

const matchesShape = z.object({
  Names: z
    .array(
      z.object({
        Abn: z.string().regex(/^\d{11}$/),
        AbnStatus: text,
        Name: z.string(),
        NameType: text,
        Postcode: text,
        State: text,
      }),
    )
    .nullish(),
});

export function isAbnLookupConfigured(): boolean {
  return Boolean(serverEnv().ABN_LOOKUP_GUID);
}

const unreadable = () => {
  console.error('[abn-lookup] unexpected response shape');
  return new AppError('INTERNAL', 'The business register sent an answer we could not read.');
};

/** The answer as an object, or null when the register says it has no such record. */
async function ask(page: string, params: Record<string, string>): Promise<unknown> {
  const guid = serverEnv().ABN_LOOKUP_GUID;
  if (!guid) {
    throw new AppError('INTERNAL', 'The business register is not connected to this system.');
  }
  const url = new URL(page, BASE_URL);
  url.search = new URLSearchParams({ ...params, callback: 'callback', guid }).toString();

  let body: string;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await response.text();
  } catch (error) {
    // Never the message of a failed fetch: it can hold the address, and the address has the GUID.
    console.error('[abn-lookup] no answer', { type: error instanceof Error ? error.name : '' });
    throw new AppError('INTERNAL', 'The business register did not respond. Try again shortly.');
  }

  const inner = /^\s*callback\s*\(([\s\S]*)\)\s*;?\s*$/.exec(body)?.[1];
  let answer: unknown;
  try {
    answer = JSON.parse(inner ?? '');
  } catch {
    throw unreadable();
  }
  const message = z.object({ Message: text }).safeParse(answer);
  if (!message.success) throw unreadable();
  if (!message.data.Message) return answer;
  if (NO_RECORD.test(message.data.Message)) return null;
  console.error('[abn-lookup] refused', {
    message: message.data.Message.replaceAll(guid, '[guid]').slice(0, 200),
  });
  throw new AppError(
    'INTERNAL',
    'The business register refused the request. Check ABN_LOOKUP_GUID is the one it emailed you.',
  );
}

async function details(page: string, params: Record<string, string>) {
  const answer = await ask(page, params);
  if (answer === null) return null;
  const parsed = detailsShape.safeParse(answer);
  if (!parsed.success) throw unreadable();
  const found = parsed.data;
  const active = found.AbnStatus.trim().toLowerCase() === 'active';
  return {
    abn: found.Abn,
    acn: found.Acn,
    active,
    status: found.AbnStatus.trim(),
    statusFrom: found.AbnStatusEffectiveFrom,
    entityName: found.EntityName ?? '',
    entityType: found.EntityTypeName,
    // A cancelled ABN is not registered for GST, whatever is left in the field.
    gstFrom: active ? found.Gst : null,
    state: found.AddressState,
    postcode: found.AddressPostcode,
    businessNames: [
      ...new Set((found.BusinessName ?? []).map((name) => name.trim()).filter(Boolean)),
    ],
  } satisfies RegisterRecord;
}

/** The register's record of an ABN (eleven digits, no spaces); null when it was never issued. */
export async function lookUpAbn(abn: string): Promise<RegisterRecord | null> {
  const record = await details('AbnDetails.aspx', { abn });
  // An answer about another business must never be taken for this one.
  if (record && record.abn !== abn) throw unreadable();
  return record;
}

/** The register's record of the company with this ACN (nine digits, no spaces). */
export function lookUpAcn(acn: string): Promise<RegisterRecord | null> {
  return details('AcnDetails.aspx', { acn });
}

/** Businesses with a name like this one, best match first, one row per ABN. */
export async function searchRegisterNames(name: string): Promise<RegisterMatch[]> {
  const answer = await ask('MatchingNames.aspx', { name, maxResults: String(MAX_MATCHES) });
  if (answer === null) return [];
  const parsed = matchesShape.safeParse(answer);
  if (!parsed.success) throw unreadable();
  const seen = new Set<string>();
  return (parsed.data.Names ?? []).flatMap((row) => {
    if (seen.has(row.Abn)) return [];
    seen.add(row.Abn);
    return [
      {
        abn: row.Abn,
        name: row.Name.trim(),
        nameType: row.NameType,
        active: row.AbnStatus === ACTIVE_CODE,
        state: row.State,
        postcode: row.Postcode,
      },
    ];
  });
}
