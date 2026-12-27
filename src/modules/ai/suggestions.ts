/** What MeroAI offers in its message box (ADR-147). Pure, so it is tested without a browser. */

export type SuggestionAbilities = {
  invoices: boolean;
  rosters: boolean;
  contacts: boolean;
  nextActions: boolean;
  tasks: boolean;
  reviewTasks: boolean;
};

export type Suggestion = {
  key: 'follow_up' | 'task' | 'overdue' | 'invoice' | 'roster' | 'document' | 'next';
  /** Exactly what Tab types. A trailing space means the person finishes the sentence. */
  text: string;
};

/** It needs a file, so taking it asks for one. */
export const DOCUMENT_SUGGESTION = 'Summarise this document';

/** The page each suggestion belongs to: on that page it is offered first. */
const HOME: Record<Suggestion['key'], RegExp> = {
  follow_up: /^\/(contacts|opportunities)(\/|$)/,
  task: /^\/opportunities\//,
  overdue: /^\/tasks(\/|$)/,
  invoice: /^\/invoices(\/|$)/,
  roster: /^\/roster(\/|$)/,
  document: /^\/documents(\/|$)/,
  next: /^\/dashboard$/,
};

/**
 * The things this person may ask for, those that fit the page on screen first. A question already
 * asked in this conversation goes to the back.
 */
export function suggestionsFor({
  abilities,
  pathname,
  onContact,
  onRecord,
  contactLabel,
  asked = [],
}: {
  abilities: SuggestionAbilities;
  pathname: string;
  /** One contact is open, so "this contact" means something. */
  onContact: boolean;
  /** A contact or an opportunity is open. */
  onRecord: boolean;
  contactLabel: string;
  asked?: readonly string[];
}): Suggestion[] {
  const contact = contactLabel.toLowerCase();
  const all: (Suggestion | false)[] = [
    abilities.contacts && {
      key: 'follow_up',
      text: onContact ? `Email a follow-up to this ${contact}` : 'Email a follow-up to ',
    },
    abilities.tasks && {
      key: 'task',
      text: onRecord ? 'Create a task for this record to ' : 'Create a task to ',
    },
    abilities.reviewTasks && { key: 'overdue', text: 'Show my overdue tasks' },
    abilities.invoices && {
      key: 'invoice',
      text: onContact ? `Create an invoice for this ${contact} for ` : 'Create an invoice for ',
    },
    abilities.rosters && { key: 'roster', text: 'Build next week’s roster' },
    { key: 'document', text: DOCUMENT_SUGGESTION },
    abilities.nextActions && { key: 'next', text: 'What should I do next?' },
  ];
  const rank = (suggestion: Suggestion) =>
    asked.some((text) => text.startsWith(suggestion.text.trim()))
      ? 2
      : HOME[suggestion.key].test(pathname)
        ? 0
        : 1;
  return all.filter((suggestion) => suggestion !== false).sort((a, b) => rank(a) - rank(b));
}

/** Typing fewer letters than this could mean anything, so nothing is offered. */
const MIN_TYPED = 2;

/**
 * What Tab would type now: with an empty box, the suggestion being shown; part-way through a
 * sentence, the one it could become. Null when there is nothing to offer.
 */
export function offered(
  typed: string,
  suggestions: readonly Suggestion[],
  index: number,
): Suggestion | null {
  if (!typed) return suggestions[index % Math.max(1, suggestions.length)] ?? null;
  if (typed.trim().length < MIN_TYPED) return null;
  // People type a straight apostrophe; the suggestion has a curly one.
  const plain = (text: string) => text.toLowerCase().replaceAll('’', "'");
  return (
    suggestions.find(
      ({ text }) => text.trimEnd().length > typed.length && plain(text).startsWith(plain(typed)),
    ) ?? null
  );
}
