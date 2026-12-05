import type { RunwayDto } from "@hale/contracts";

// Pure: the capital chart of «Сегодня» as points on a canvas (task К3). No native imports.

export interface CapitalPoint {
  date: string;
  /** Kopecks. */
  value: number;
}

export interface CapitalSeries {
  /** The period's days that have a row, up to today, oldest first; the last is today's. Empty without today's row. */
  past: CapitalPoint[];
  /** From today to the runway's last day, today first; a day with a payment has two points, a step. Empty with no forecast. */
  future: CapitalPoint[];
}

/**
 * What the chart draws, in money.
 *
 * The past is the server's rows as they are (`total` of `GET /capital`). A day the server has no row for is not
 * invented: the line simply goes straight from the row before to the row after.
 *
 * The dashes are not a calculation of the phone's. The server's runway (`runway` of `GET /today`) already says how
 * the own money goes day by day until the income, if each day spends its limit and each payment is paid. Each of its
 * days is drawn at today's capital plus what the runway moved since its own today:
 * `capital(day) = total(today) + (runway.balance(day) − runway.balance(today))`. A payment leaves on its day as a
 * straight step down, exactly as on the runway's own chart (the next day's balance already has it taken off).
 *
 * No dashes without a runway (an older server), with a runway of one day, or when the runway has no point for today.
 */
export function capitalSeries(
  days: readonly { date: string; total: number }[],
  from: string,
  today: string,
  runway: RunwayDto | null | undefined,
): CapitalSeries {
  // ISO dates compare as text.
  const past = days
    .filter((d) => d.date >= from && d.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ date: d.date, value: d.total }));
  const now = past[past.length - 1];
  if (!now || now.date !== today) return { past: [], future: [] };

  const points = (runway?.points ?? []).filter((p) => p.date >= today);
  const first = points[0];
  if (!runway || !first || first.date !== today || points.length < 2) return { past, future: [] };
  const future: CapitalPoint[] = [];
  points.forEach((p, i) => {
    const value = now.value + (p.balance - first.balance);
    future.push({ date: p.date, value });
    const paid = runway.events.reduce((sum, e) => sum + (e.date === p.date ? e.amount : 0), 0);
    if (paid > 0 && i < points.length - 1) future.push({ date: p.date, value: value - paid });
  });
  return { past, future };
}

export interface CapitalChart {
  /** The solid line; empty with fewer than two days of the past. */
  past: { x: number; y: number }[];
  /** The dashed line, starting at today's point; empty with no forecast. */
  future: { x: number; y: number }[];
  /** Today's dot; null when there is nothing to draw. */
  today: { x: number; y: number } | null;
}

/** Where today stands across the width when both a past and a forecast are drawn. */
export const TODAY_AT = 0.6;

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * The series as points. Across: the past stands by its dates from the left edge to today, the forecast by its dates
 * from today to the right edge; each part has its own scale of days, so a year of the past does not squeeze a week
 * of the forecast into nothing. With no forecast the past takes the whole width; with today alone the dot is at the
 * left edge. Down: the highest value of both parts is `pad` under the top, the lowest `pad` above the bottom; a flat
 * line stands in the middle. Zero has no place of its own: the chart shows how the capital moves, not how far it is
 * from nothing.
 */
export function capitalChart(series: CapitalSeries, width: number, height: number, pad: number): CapitalChart {
  const { past, future } = series;
  const now = past[past.length - 1];
  if (!now || width <= 0) return { past: [], future: [], today: null };

  const values = [...past, ...future].map((p) => p.value);
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  const y = (value: number) => (hi === lo ? height / 2 : pad + ((hi - value) * (height - pad * 2)) / (hi - lo));

  const hasPast = past.length > 1;
  const hasFuture = future.length > 1;
  const todayX = !hasPast ? 0 : hasFuture ? width * TODAY_AT : width;
  const spread = (points: CapitalPoint[], x0: number, x1: number) => {
    const start = points[0]!.date;
    const total = daysBetween(start, points[points.length - 1]!.date);
    return points.map((p) => ({ x: total > 0 ? x0 + ((x1 - x0) * daysBetween(start, p.date)) / total : x0, y: y(p.value) }));
  };
  return {
    past: hasPast ? spread(past, 0, todayX) : [],
    future: hasFuture ? spread(future, todayX, width) : [],
    today: { x: todayX, y: y(now.value) },
  };
}
