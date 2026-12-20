export type MatchReason = 'email' | 'phone' | 'domain' | 'name';

export type ContactSide = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  ownerName: string | null;
  createdAt: Date;
};

export type OrganizationSide = {
  id: string;
  name: string;
  email: string | null;
  website: string | null;
  city: string | null;
  createdAt: Date;
  people: number;
};

export type DuplicatePair<T> = { first: T; second: T; reasons: MatchReason[]; score: number };
