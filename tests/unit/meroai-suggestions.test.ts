import { describe, expect, it } from 'vitest';

import { offered, suggestionsFor } from '@/modules/ai/suggestions';

const everything = {
  invoices: true,
  rosters: true,
  contacts: true,
  nextActions: true,
  tasks: true,
  reviewTasks: true,
};
const nothing = {
  invoices: false,
  rosters: false,
  contacts: false,
  nextActions: false,
  tasks: false,
  reviewTasks: false,
};
const page = {
  abilities: everything,
  pathname: '/dashboard',
  onContact: false,
  onRecord: false,
  contactLabel: 'Contact',
};

describe('MeroAI suggestions (ADR-147)', () => {
  it('offers only what the person may do', () => {
    expect(suggestionsFor({ ...page, abilities: nothing }).map((s) => s.key)).toEqual(['document']);
    expect(suggestionsFor(page)).toHaveLength(7);
  });

  it('puts what fits the page first', () => {
    const first = (pathname: string) => suggestionsFor({ ...page, pathname })[0]?.key;
    expect(first('/roster')).toBe('roster');
    expect(first('/invoices/new')).toBe('invoice');
    expect(first('/tasks')).toBe('overdue');
    expect(first('/documents')).toBe('document');
    expect(first('/dashboard')).toBe('next');
  });

  it('names the open record in the business’s own words', () => {
    const texts = suggestionsFor({
      ...page,
      pathname: '/contacts/1',
      onContact: true,
      onRecord: true,
      contactLabel: 'Customer',
    }).map((s) => s.text);
    expect(texts[0]).toBe('Email a follow-up to this customer');
    expect(texts).toContain('Create an invoice for this customer for ');
  });

  it('moves a question already asked to the back', () => {
    const list = suggestionsFor({ ...page, asked: ['What should I do next?'] });
    expect(list.at(-1)?.key).toBe('next');
  });

  it('goes round the list while the box is empty', () => {
    const list = suggestionsFor(page);
    expect(offered('', list, 0)).toBe(list[0]);
    expect(offered('', list, 7)).toBe(list[0]);
    expect(offered('', [], 3)).toBeNull();
  });

  it('finishes a sentence already started, whatever the case or apostrophe', () => {
    const list = suggestionsFor(page);
    expect(offered('create an', list, 0)?.key).toBe('invoice');
    expect(offered("Build next week's", list, 0)?.key).toBe('roster');
    expect(offered('c', list, 0)).toBeNull();
    expect(offered('Something else', list, 0)).toBeNull();
    // Nothing left to add.
    expect(offered('Show my overdue tasks', list, 0)).toBeNull();
    expect(offered('Create an invoice for ', list, 0)).toBeNull();
  });
});
