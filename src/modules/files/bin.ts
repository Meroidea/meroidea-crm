/** How long a deleted document stays in the Bin before its files are removed for good (ADR-110). */
export const BIN_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a document that went to the Bin at `deletedAt` is removed for good. */
export function binRemovalDate(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + BIN_DAYS * DAY_MS);
}

/** Whole days left before removal, never below zero (the sweep runs once a day). */
export function binDaysLeft(deletedAt: Date, now = new Date()): number {
  return Math.max(0, Math.ceil((binRemovalDate(deletedAt).getTime() - now.getTime()) / DAY_MS));
}
