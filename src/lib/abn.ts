/** The ABR's check for an Australian Business Number: 11 digits, weighted, modulus 89. */
export function isValidAbn(value: string): boolean {
  const digits = value.replace(/\s/g, '');
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = [...digits].reduce((total, digit, index) => {
    const value = index === 0 ? Number(digit) - 1 : Number(digit);
    return total + value * weights[index]!;
  }, 0);
  return sum % 89 === 0;
}

/** ASIC's check for an Australian Company Number: nine digits, weighted, modulus 10. */
export function isValidAcn(value: string): boolean {
  const digits = value.replace(/\s/g, '');
  if (!/^\d{9}$/.test(digits)) return false;
  const sum = [...digits.slice(0, 8)].reduce(
    (total, digit, index) => total + Number(digit) * (8 - index),
    0,
  );
  return (10 - (sum % 10)) % 10 === Number(digits[8]);
}

/** The usual 2-3-3-3 grouping, so an ABN reads the same everywhere. */
export function formatAbn(value: string): string {
  const digits = value.replace(/[\s-]/g, '');
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
}

/** What the Australian Business Register publishes about one ABN (ADR-152). */
export type RegisterRecord = {
  /** Eleven digits, no spaces. */
  abn: string;
  acn: string | null;
  active: boolean;
  /** The register's own word: "Active" or "Cancelled". */
  status: string;
  /** When that status began, YYYY-MM-DD. */
  statusFrom: string | null;
  /** The legal name; a sole trader's is their own name, surname first. */
  entityName: string;
  entityType: string | null;
  /** Registered for GST since, YYYY-MM-DD; null when not registered. */
  gstFrom: string | null;
  state: string | null;
  postcode: string | null;
  businessNames: string[];
};

/** One result of a search by name; choosing it looks its ABN up in full. */
export type RegisterMatch = {
  abn: string;
  name: string;
  /** "Entity Name", "Business Name", "Trading Name"… */
  nameType: string | null;
  active: boolean;
  state: string | null;
  postcode: string | null;
};

/** Words in any order, without punctuation, and with PTY LTD spelt one way. */
function nameKey(name: string): string {
  const spelt: Record<string, string> = { ltd: 'limited', pty: 'proprietary', '&': 'and' };
  return (name.toLowerCase().match(/[\p{L}\p{N}]+|&/gu) ?? [])
    .map((word) => spelt[word] ?? word)
    .filter((word) => word !== 'the')
    .sort()
    .join(' ');
}

/**
 * Whether any of these names is one the register has for the ABN. A valid ABN that belongs to
 * somebody else passes every other check, so this is what catches it.
 */
export function isNameOnRegister(names: string[], record: RegisterRecord): boolean {
  const known = new Set([record.entityName, ...record.businessNames].map(nameKey));
  return names.some((name) => name.trim() !== '' && known.has(nameKey(name)));
}
