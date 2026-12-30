import { addDays, type Minor } from "./money";

export interface RunwayInput {
  today: string;
  /** The day the next income comes (or the horizon's end): the last point. */
  endOn: string;
  /** Own money with reserves and the payments below already taken out. */
  free: Minor;
  dailyLimit: Minor;
  /**
   * What each day after today spends, when it is not `dailyLimit`: on the day the shortage came on, today keeps
   * its morning limit while the days after it already run on the shortage one. Defaults to `dailyLimit`.
   */
  laterLimit?: Minor;
  /** What is left of today's limit; negative when overspent. */
  leftToday: Minor;
  /** Unpaid payments up to `endOn`, in hryvnias. Overdue ones count today; one on `endOn` leaves before it. */
  payments: readonly { date: string; amount: Minor }[];
}

export interface Runway {
  /** Money at the start of each day, from today to `endOn`. */
  points: { date: string; balance: Minor }[];
  /** What is left on `endOn` if every day spends its limit. */
  reserve: Minor;
  /** The day the money ends: its spending or payment takes the balance below zero. Null if none does. */
  zeroOn: string | null;
}

/**
 * The money day by day until the next income: today spends what is left of its limit, each later
 * day its whole limit (or `laterLimit`), and a payment leaves on its day. Pure; the same input gives the same answer.
 */
export function runway(i: RunwayInput): Runway {
  let balance = i.free + i.payments.reduce((s, p) => s + p.amount, 0);
  const points = [{ date: i.today, balance }];
  const day = (p: { date: string }) => (p.date <= i.today ? i.today : p.date);
  for (let d = i.today; d < i.endOn; d = addDays(d, 1)) {
    const spend = d === i.today ? Math.max(0, i.leftToday) : (i.laterLimit ?? i.dailyLimit);
    const paid = i.payments.reduce((s, p) => s + (day(p) === d ? p.amount : 0), 0);
    balance -= spend + paid;
    points.push({ date: addDays(d, 1), balance });
  }
  // A payment due on `endOn` (the income day) is reserved in advance (Б47 (1)): it leaves before the last point.
  const onEnd = i.payments.reduce((s, p) => s + (day(p) >= i.endOn ? p.amount : 0), 0);
  if (onEnd !== 0) {
    balance -= onEnd;
    points[points.length - 1] = { date: points[points.length - 1]!.date, balance };
  }
  const below = points.findIndex((p) => p.balance < 0);
  return { points, reserve: balance, zeroOn: below < 0 ? null : points[Math.max(0, below - 1)]!.date };
}

/**
 * Task СБ3, the owner's answer «12А»: the same stretch at the usual pace — `avgDailySpend`, the average spent a day
 * over the last days, today left out. Today takes what is left of the usual day after `spentToday` (nothing once it is
 * passed: `free` already holds what was spent), each later day the whole usual day; the payments leave as in `runway`.
 * The limit plays no part then, `laterLimit` included. Without a spending history (`avgDailySpend` is 0 or below)
 * there is no pace to draw: the line goes by the limit and is `runway(i)` itself.
 *
 * `runway` is only called here, never changed: the limit's line stays what the limit and «До дохода» stand on.
 */
export function usualRunway(i: RunwayInput & { avgDailySpend: Minor; spentToday: Minor }): Runway {
  if (i.avgDailySpend <= 0) return runway(i);
  return runway({
    today: i.today,
    endOn: i.endOn,
    free: i.free,
    dailyLimit: i.avgDailySpend,
    leftToday: i.avgDailySpend - i.spentToday,
    payments: i.payments,
  });
}
