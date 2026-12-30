import { type Minor, addDays } from "./money";

const WEEK_DAYS = 7;

/** The Monday of the week `date` is in; `date` itself when it is a Monday. */
export function mondayOf(date: string): string {
  // 0 is Sunday in `getUTCDay`; a date string read as UTC midnight keeps its own weekday.
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

export interface WeekSpendInput {
  /** The Kyiv day. */
  today: string;
  /** What counted against the limit on each day (`spentByDaySql`); a day with no counted row is not in it. */
  spentByDay: ReadonlyMap<string, Minor>;
  /** The average spent a day over the 7 days before today: the pace of `runOutDate`, `pace` and `usualRunway`. */
  avgDailySpend: Minor;
}

export interface WeekSpend {
  /** Monday to Sunday of the week `today` is in. `spent` is set up to today and absent on the days after it. */
  days: { date: string; spent?: Minor }[];
  /** `avgDailySpend`; absent without a spending history. */
  usualDaily?: Minor;
}

/**
 * Task СБ7а: this week day by day for the «Эта неделя» block, in whole hryvnia kopecks. No new accounting: a day's
 * sum is what counted against the limit that day by the one rule of `ledger.ts`, the usual day is the pace the
 * usual-pace line already goes by.
 *
 * - The week is Monday to Sunday and always seven days, whatever month or year they fall in.
 * - A day up to today has a sum, 0 when nothing counted. A day after today has none: it has not happened, and a zero
 *   would read as a day without spending.
 * - Nothing is clamped: a day whose refunds are above its spending is below zero, as its header in «Операции» is
 *   above it.
 * - Without a spending history (`avgDailySpend` is 0 or below) there is no usual day, as there is no pace for
 *   `usualRunway`: the field is absent rather than a zero the app would draw as a line on the floor.
 */
export function weekSpend(i: WeekSpendInput): WeekSpend {
  const monday = mondayOf(i.today);
  const days: WeekSpend["days"] = [];
  for (let n = 0; n < WEEK_DAYS; n++) {
    const date = addDays(monday, n);
    days.push(date <= i.today ? { date, spent: i.spentByDay.get(date) ?? 0 } : { date });
  }
  return { days, ...(i.avgDailySpend > 0 ? { usualDaily: i.avgDailySpend } : {}) };
}
