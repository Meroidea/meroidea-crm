import { daysBetweenDates } from '@/lib/dates';
import { EXPIRY_WARNING_DAYS } from '@/modules/documents/formats';

/**
 * What can be kept in a staff member's file (ADR-133). Pure; shared by the browser and the server.
 * The words are ones any employer uses: a trade's own certificate is a "Certificate" with a name.
 */
export const DOCUMENT_CATEGORIES = [
  'identity',
  'work_rights',
  'qualification',
  'cv',
  'contract',
  'other',
] as const;
export type StaffDocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

type TypeInfo = {
  label: string;
  category: StaffDocumentCategory;
  /** Normally has an expiry date, so a missing one is pointed out. */
  expires?: boolean;
  /** Needs a name of its own, because the type alone does not say what it is. */
  named?: boolean;
};

export const STAFF_DOCUMENT_TYPES = {
  passport: { label: 'Passport', category: 'identity', expires: true },
  citizenship: { label: 'Citizenship certificate', category: 'identity' },
  drivers_licence: { label: 'Driver’s licence', category: 'identity', expires: true },
  birth_certificate: { label: 'Birth certificate', category: 'identity' },
  other_identity: { label: 'Other identity document', category: 'identity', named: true },
  visa: { label: 'Visa', category: 'work_rights', expires: true },
  work_rights_check: { label: 'Right-to-work check', category: 'work_rights' },
  first_aid: { label: 'First aid certificate', category: 'qualification', expires: true },
  police_check: { label: 'Police check', category: 'qualification' },
  licence: {
    label: 'Licence or permit',
    category: 'qualification',
    expires: true,
    named: true,
  },
  certificate: { label: 'Certificate', category: 'qualification', named: true },
  degree: { label: 'Degree or diploma', category: 'qualification', named: true },
  resume: { label: 'Résumé or CV', category: 'cv' },
  cover_letter: { label: 'Cover letter', category: 'cv' },
  reference: { label: 'Reference', category: 'cv' },
  signed_contract: { label: 'Signed contract', category: 'contract' },
  contract_change: { label: 'Change to a contract', category: 'contract' },
  other: { label: 'Other', category: 'other', named: true },
} as const satisfies Record<string, TypeInfo>;

export type StaffDocumentType = keyof typeof STAFF_DOCUMENT_TYPES;
export const STAFF_DOCUMENT_TYPE_KEYS = Object.keys(STAFF_DOCUMENT_TYPES) as [
  StaffDocumentType,
  ...StaffDocumentType[],
];

export function staffDocumentType(key: string): TypeInfo {
  return (
    (STAFF_DOCUMENT_TYPES as Record<string, TypeInfo>)[key] ?? {
      label: 'Document',
      category: 'other',
    }
  );
}

export const CATEGORY_LABELS: Record<StaffDocumentCategory, string> = {
  identity: 'Identity',
  work_rights: 'Visa and right to work',
  qualification: 'Qualifications',
  cv: 'Résumé and references',
  contract: 'Contracts',
  other: 'Other (hidden from the staff member)',
};

/** Which tab of the profile's Documents & contracts section lists which kinds. */
export const TAB_CATEGORIES = {
  contracts: ['contract'],
  files: ['identity', 'work_rights', 'cv', 'other'],
  qualifications: ['qualification'],
} as const satisfies Record<string, readonly StaffDocumentCategory[]>;

/** What a member of staff may send in about themselves; the database enforces the same list. */
export const OWN_CATEGORIES: readonly StaffDocumentCategory[] = [
  'identity',
  'work_rights',
  'qualification',
  'cv',
];

export type StaffDocumentState =
  | { kind: 'to_check' }
  | { kind: 'replaced' }
  | { kind: 'expired'; days: number }
  | { kind: 'soon'; days: number }
  | { kind: 'no_expiry' }
  | { kind: 'ok' };

/** Where a document stands today. Dates are calendar dates in the business's own timezone. */
export function staffDocumentState(
  document: {
    documentType: string;
    expiresOn: string | null;
    checkedAt: Date | null;
    supersededAt: Date | null;
  },
  today: string,
): StaffDocumentState {
  if (document.supersededAt) return { kind: 'replaced' };
  if (!document.checkedAt) return { kind: 'to_check' };
  if (!document.expiresOn) {
    return { kind: staffDocumentType(document.documentType).expires ? 'no_expiry' : 'ok' };
  }
  const days = daysBetweenDates(today, document.expiresOn);
  if (days < 0) return { kind: 'expired', days: -days };
  if (days <= EXPIRY_WARNING_DAYS) return { kind: 'soon', days };
  return { kind: 'ok' };
}

export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
