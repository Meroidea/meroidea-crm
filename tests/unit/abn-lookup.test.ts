import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatAbn, isNameOnRegister, isValidAcn } from '@/lib/abn';
import { findOnRegister } from '@/modules/platform/register';
import { lookUpAbn, searchRegisterNames } from '@/server/abn-lookup';

const GUID = '00000000-0000-0000-0000-000000000000';
const env: { ABN_LOOKUP_GUID?: string } = {};
vi.mock('@/server/env', () => ({ serverEnv: () => env }));

const admin = { userId: 'owner', email: 'owner@example.com' };
const ABN = '51824753556';
const details = {
  Abn: ABN,
  AbnStatus: 'Active',
  AbnStatusEffectiveFrom: '2000-11-01',
  Acn: '',
  AddressDate: '2020-01-01',
  AddressPostcode: '2600',
  AddressState: 'ACT',
  BusinessName: ['Harbour Cafe', 'Harbour Cafe', 'Example (Brackets) Co'],
  EntityName: 'EXAMPLE HOLDINGS PTY LTD',
  EntityTypeCode: 'PRV',
  EntityTypeName: 'Australian Private Company',
  Gst: '2000-07-01',
  Message: '',
};
const empty = { ...details, Abn: '', AbnStatus: '', EntityName: '', BusinessName: [], Gst: null };

const fetchMock = vi.fn();
const answer = (value: unknown) =>
  fetchMock.mockImplementation(async () => new Response(`callback(${JSON.stringify(value)})`));
const asked = () => new URL(String(fetchMock.mock.calls[0]?.[0]));
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  env.ABN_LOOKUP_GUID = GUID;
  vi.stubGlobal('fetch', fetchMock);
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  // The GUID is in the address of every request: it must never reach the log.
  expect(JSON.stringify(logged.mock.calls)).not.toContain(GUID);
  logged.mockRestore();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe('reading the register', () => {
  it('reads a record out of its JSONP wrapper', async () => {
    answer(details);
    expect(await lookUpAbn(ABN)).toEqual({
      abn: ABN,
      acn: null,
      active: true,
      status: 'Active',
      statusFrom: '2000-11-01',
      entityName: 'EXAMPLE HOLDINGS PTY LTD',
      entityType: 'Australian Private Company',
      gstFrom: '2000-07-01',
      state: 'ACT',
      postcode: '2600',
      businessNames: ['Harbour Cafe', 'Example (Brackets) Co'],
    });
    expect(asked().pathname).toBe('/json/AbnDetails.aspx');
    expect(asked().searchParams.get('abn')).toBe(ABN);
  });

  it('never shows a cancelled ABN as registered for GST', async () => {
    answer({ ...details, AbnStatus: 'Cancelled' });
    expect(await lookUpAbn(ABN)).toMatchObject({ active: false, gstFrom: null });
  });

  it('takes only "No record found" to mean there is none', async () => {
    answer({ ...empty, Abn: ABN, Message: 'No record found' });
    expect(await lookUpAbn(ABN)).toBeNull();
    answer({ ...empty, Message: 'The GUID entered is not recognised as a Registered Party' });
    await expect(lookUpAbn(ABN)).rejects.toThrow('refused the request');
  });

  it('refuses an empty record, another business’s record, and anything that is not JSONP', async () => {
    answer(empty);
    await expect(lookUpAbn(ABN)).rejects.toThrow('could not read');
    answer({ ...details, Abn: '53004085616' });
    await expect(lookUpAbn(ABN)).rejects.toThrow('could not read');
    fetchMock.mockImplementation(async () => new Response('<html>Down for maintenance</html>'));
    await expect(lookUpAbn(ABN)).rejects.toThrow('could not read');
  });

  it('says so when the register does not answer, without giving the address away', async () => {
    fetchMock.mockRejectedValue(new TypeError(`fetch failed: https://x/?guid=${GUID}`));
    await expect(lookUpAbn(ABN)).rejects.toThrow('did not respond');
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));
    await expect(lookUpAbn(ABN)).rejects.toThrow('did not respond');
  });

  it('lists each business once in a search by name, with its status', async () => {
    const row = { Name: 'HARBOUR CAFE', NameType: 'Business Name', Postcode: '2000', State: 'NSW' };
    answer({
      Message: '',
      Names: [
        { ...row, Abn: ABN, AbnStatus: '0000000001', Score: 100, IsCurrent: true },
        { ...row, Abn: ABN, AbnStatus: '0000000001', Score: 90, IsCurrent: true },
        { ...row, Abn: '53004085616', AbnStatus: '0000000002', Score: 80, IsCurrent: false },
      ],
    });
    const matches = await searchRegisterNames('Harbour & Cafe');
    expect(matches.map((match) => [match.abn, match.active])).toEqual([
      [ABN, true],
      ['53004085616', false],
    ]);
    expect(asked().searchParams.get('name')).toBe('Harbour & Cafe');
  });
});

describe('what was typed', () => {
  it('sends an ABN, an ACN and a name to the right search', async () => {
    answer(details);
    await findOnRegister(admin, '51 824 753 556');
    await findOnRegister(admin, '004 085 616');
    answer({ Message: '', Names: [] });
    await findOnRegister(admin, '7 Seas Cafe');
    expect(fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/json/AbnDetails.aspx',
      '/json/AcnDetails.aspx',
      '/json/MatchingNames.aspx',
    ]);
  });

  it('does not ask about a number with a typing error', async () => {
    await expect(findOnRegister(admin, '51 824 753 557')).rejects.toThrow('not a valid ABN');
    await expect(findOnRegister(admin, '004 085 617')).rejects.toThrow('not a valid ABN');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('rules', () => {
  it('checks an ACN and groups an ABN', () => {
    expect(isValidAcn('004 085 616')).toBe(true);
    expect(isValidAcn('004 085 617')).toBe(false);
    expect(formatAbn('51824753556')).toBe('51 824 753 556');
  });

  it('matches names however they are written, and not another business’s', async () => {
    answer(details);
    const record = (await lookUpAbn(ABN))!;
    expect(isNameOnRegister(['Example Holdings Pty. Limited'], record)).toBe(true);
    expect(isNameOnRegister(['The Harbour Cafe'], record)).toBe(true);
    expect(isNameOnRegister(['Holdings'], record)).toBe(false);
    expect(isNameOnRegister(['', 'Somebody Else Pty Ltd'], record)).toBe(false);
  });
});
