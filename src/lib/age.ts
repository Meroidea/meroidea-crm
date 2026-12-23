/** Nobody younger than this may use Meroidea, whatever a business is set to (ADR-131). */
export const YOUNGEST_USER_AGE = 16;

/**
 * Whole years between a date of birth and `today` (both "2026-12-23"), or null when it is not a
 * date. Someone born on 29 February has their birthday on 1 March in other years, as in
 * PostgreSQL's age(), which app.user_age_status uses.
 */
export function ageOn(dateOfBirth: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  // Not yet had this year's birthday.
  return today.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}
