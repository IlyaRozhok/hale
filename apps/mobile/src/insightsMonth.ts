import type { InsightsMonthDto } from "@hale/contracts";

// Pure: which month «Итоги» show (task Н4). No native imports, no interface text.

/**
 * The first days of a month: its own figures are still two rows and an empty screen, so «Итоги» open on the month
 * before. The builder's choice; the same three days a month's spike waits before it is said (`observation.ts`).
 */
const FIRST_DAYS = 3;

export const monthOf = (day: string): string => day.slice(0, 7);

/** "2026-11" and a number of months later. */
export function shiftMonth(month: string, by: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

/** Whether a Kyiv day is one of the first of its month. */
export const isMonthStart = (day: string): boolean => Number(day.slice(8, 10)) <= FIRST_DAYS;

/** A category spent on only in the month before has nothing to show for this one. */
export const isShown = (c: InsightsMonthDto["categories"][number]): boolean => c.count > 0 || c.spent !== 0;

/** Nothing to open a month for: no spending and no payments outside the limit. */
const isEmpty = (d: InsightsMonthDto): boolean => !d.categories.some(isShown) && (d.otherPayments ?? 0) === 0;

/**
 * «Итоги» as they were opened. The month is kept by its name, not as a number of months back, so midnight on the
 * last day of a month does not move the screen to another one.
 */
export interface Opened {
  /** The Kyiv day of the opening. */
  day: string;
  /** The month on the screen; null until it is known whether the month before has anything in it. */
  month: string | null;
  /** What the person went to by themselves: an earlier month, or the one running then; null when nothing. */
  picked: "earlier" | "running" | null;
}

export const openedOn = (day: string): Opened => ({ day, month: null, picked: null });

/**
 * «Итоги» come on the screen again. The same day they are as they were left. On a new day the month is found anew,
 * unless the person chose it: an earlier month stays, the running one stays while it runs.
 */
export function reopened(o: Opened, today: string): Opened {
  if (o.day === today) return o;
  const stays = o.picked === "earlier" || (o.picked === "running" && o.month === monthOf(today));
  return stays ? { ...o, day: today } : openedOn(today);
}

/** The person goes to a month by themselves: with an arrow, the line of the running month, or its lead from «Обзор». */
export function pickMonth(month: string, today: string): Opened {
  return { day: today, month, picked: month < monthOf(today) ? "earlier" : "running" };
}

/** The month to ask for first at an opening: the one before in the first days, otherwise the running one. */
export const firstAsked = (day: string): string => shiftMonth(monthOf(day), isMonthStart(day) ? -1 : 0);

/**
 * The month an opening settles on. `before` is the answer for `firstAsked` in the first days: undefined while there
 * is none (null then: not known yet). A month before with nothing in it (a new person) gives way to the running one.
 */
export function openingMonth(day: string, before: InsightsMonthDto | null | undefined): string | null {
  if (!isMonthStart(day)) return monthOf(day);
  if (before === undefined) return null;
  return before !== null && isEmpty(before) ? monthOf(day) : firstAsked(day);
}
