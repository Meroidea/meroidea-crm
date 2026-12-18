/** One record the command bar found (ADR-115); the address is built on the server. */
export type SearchHit = {
  id: string;
  label: string;
  /** A second line: the contact, the stage, the project. Never an email or phone number. */
  hint: string | null;
  href: string;
};

export type SearchGroupKey =
  'contacts' | 'organizations' | 'opportunities' | 'projects' | 'tasks' | 'staff';

export type SearchGroup = { key: SearchGroupKey; title: string; hits: SearchHit[] };
