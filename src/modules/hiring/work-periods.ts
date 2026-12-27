import { addDaysToDate, mondayOf } from '@/lib/dates';

/** One pay period, or one week outside any roster, of a person's time (ADR-133). Pure. */
export type WorkPeriod = {
  from: string;
  to: string;
  rosteredMinutes: number;
  workedMinutes: number;
  approvedMinutes: number;
  /** Entries still to be approved. */
  waiting: number;
  /** Gross pay on the period's payslip; null without one or without access to pay. */
  gross: string | null;
  status: 'running' | 'paid' | 'waiting' | 'approved' | 'open' | 'none';
};

export type WorkEntry = {
  date: string;
  minutes: number;
  status: 'pending' | 'approved' | 'rejected';
  running: boolean;
};

/**
 * Groups a person's time by the business's own roster periods. Time worked outside every roster
 * still counts, so it is grouped by calendar week rather than left out.
 */
export function buildWorkPeriods(input: {
  rosters: { id: string; startsOn: string; endsOn: string }[];
  entries: WorkEntry[];
  shifts: { date: string; minutes: number }[];
  payslips: { rosterId: string; gross: string; status: 'draft' | 'released' }[];
  today: string;
}): WorkPeriod[] {
  const inside = (date: string, period: { from: string; to: string }) =>
    date >= period.from && date <= period.to;
  const periods: { from: string; to: string; rosterId: string | null }[] = input.rosters.map(
    (roster) => ({ from: roster.startsOn, to: roster.endsOn, rosterId: roster.id }),
  );
  for (const { date } of [...input.entries, ...input.shifts]) {
    if (periods.some((period) => inside(date, period))) continue;
    // A week next to a roster is cut short at its edge, so no day is counted twice.
    const monday = mondayOf(date);
    const days = Array.from({ length: 7 }, (_, index) => addDaysToDate(monday, index)).filter(
      (day) => !periods.some((period) => inside(day, period)),
    );
    const at = days.indexOf(date);
    let first = at;
    let last = at;
    while (first > 0 && days[first - 1] === addDaysToDate(days[first] as string, -1)) first -= 1;
    while (days[last + 1] && days[last + 1] === addDaysToDate(days[last] as string, 1)) last += 1;
    periods.push({ from: days[first] as string, to: days[last] as string, rosterId: null });
  }

  return periods
    .map((period) => {
      const entries = input.entries.filter(
        (entry) => entry.status !== 'rejected' && inside(entry.date, period),
      );
      const total = (list: { minutes: number }[]) =>
        list.reduce((sum, item) => sum + item.minutes, 0);
      const finished = entries.filter((entry) => !entry.running);
      const waiting = finished.filter((entry) => entry.status === 'pending').length;
      const payslip = input.payslips.find((item) => item.rosterId === period.rosterId);
      const status: WorkPeriod['status'] = entries.some((entry) => entry.running)
        ? 'running'
        : payslip?.status === 'released'
          ? 'paid'
          : waiting > 0
            ? 'waiting'
            : period.to >= input.today
              ? 'open'
              : finished.length > 0
                ? 'approved'
                : 'none';
      return {
        from: period.from,
        to: period.to,
        rosteredMinutes: total(input.shifts.filter((shift) => inside(shift.date, period))),
        workedMinutes: total(finished),
        approvedMinutes: total(finished.filter((entry) => entry.status === 'approved')),
        waiting,
        gross: payslip?.gross ?? null,
        status,
      };
    })
    .filter(
      (period) =>
        period.rosteredMinutes + period.workedMinutes > 0 ||
        period.gross !== null ||
        period.status === 'running',
    )
    .sort((a, b) => b.from.localeCompare(a.from));
}
