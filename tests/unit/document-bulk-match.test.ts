import { describe, expect, it } from 'vitest';

import {
  nameTokens,
  suggestRequirement,
  type MatchCandidate,
} from '@/modules/documents/bulk-match';

const candidate = (
  id: string,
  typeName: string,
  extra: Partial<MatchCandidate> = {},
): MatchCandidate => ({ id, typeName, itemTitle: null, open: true, ...extra });

const checklist = [
  candidate('passport', 'Passport'),
  candidate('identity', 'Identity document'),
  candidate('agreement', 'Signed agreement'),
  candidate('bank', 'Bank statement'),
  candidate('transcript', 'Academic transcript'),
];

describe('bulk upload matching', () => {
  it('reads a file name as words, without its extension, numbers or filler', () => {
    expect(nameTokens('Passport_SCAN-2024 (1).PDF')).toEqual(['passport']);
    expect(nameTokens('Relevé bancaire.pdf')).toEqual(['releve', 'bancaire']);
    expect(nameTokens('IMG_0042.jpg')).toEqual([]);
  });

  it('matches a file to the requirement its name describes', () => {
    expect(suggestRequirement('passport scan.pdf', checklist)).toBe('passport');
    expect(suggestRequirement('Ana-bank-statement-March.pdf', checklist)).toBe('bank');
    expect(suggestRequirement('agreement_signed_final.pdf', checklist)).toBe('agreement');
  });

  it('accepts a shortened or plural word of four letters or more', () => {
    expect(suggestRequirement('transcripts.pdf', checklist)).toBe('transcript');
    expect(suggestRequirement('ident card.jpg', checklist)).toBe('identity');
  });

  it('suggests nothing for a name that describes no requirement', () => {
    expect(suggestRequirement('IMG_0042.jpg', checklist)).toBeNull();
    expect(suggestRequirement('holiday.png', checklist)).toBeNull();
    // "document" alone is filler, so it does not pick "Identity document".
    expect(suggestRequirement('document.pdf', checklist)).toBeNull();
  });

  it('suggests nothing when two requirements fit equally', () => {
    const twice = [candidate('a', 'Offer letter'), candidate('b', 'Offer letter')];
    expect(suggestRequirement('offer letter.pdf', twice)).toBeNull();
  });

  it('uses the item title, then a requirement still waiting, to break a tie', () => {
    const items = [
      candidate('north', 'Offer letter', { itemTitle: 'Northgate course' }),
      candidate('south', 'Offer letter', { itemTitle: 'Southbank course' }),
    ];
    expect(suggestRequirement('southbank offer letter.pdf', items)).toBe('south');
    const states = [
      candidate('done', 'Bank statement', { open: false }),
      candidate('waiting', 'Bank statement', { open: true }),
    ];
    expect(suggestRequirement('bank statement.pdf', states)).toBe('waiting');
  });

  it('prefers the requirement whose words the name covers best', () => {
    const close = [candidate('bank', 'Bank statement'), candidate('bank-letter', 'Bank letter')];
    expect(suggestRequirement('bank statement.pdf', close)).toBe('bank');
  });
});
