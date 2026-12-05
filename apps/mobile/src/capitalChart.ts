// Pure: the chart of «Обзор» as points on a canvas (task К3). No native imports.

export interface CapitalPoint {
  date: string;
  /** Kopecks: the server's total of the day. */
  value: number;
  /** The day was worked back from the operations later (К2), not seen by the server on the day: an estimate. */
  restored: boolean;
}

/**
 * What the chart draws: the server's rows from `from` to `to`, oldest first, as they are. A day the server has no
 * row for is not invented: the line simply goes straight from the row before to the row after. Empty unless the last
 * row is `to`'s — the chart ends on the day of the figure over it. There is no forecast: the line ends at that day.
 */
export function capitalSeries(days: readonly { date: string; total: number; restored?: boolean }[], from: string, to: string): CapitalPoint[] {
  // ISO dates compare as text.
  const points = days
    .filter((d) => d.date >= from && d.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ date: d.date, value: d.total, restored: d.restored === true }));
  return points[points.length - 1]?.date === to ? points : [];
}

export interface CapitalScale {
  /** The lowest and the highest line, in kopecks. */
  lo: number;
  hi: number;
  /** The lines stand this far apart. */
  step: number;
  ticks: [number, number, number];
}

/** A whole hryvnia: the finest step. */
const UNIT = 100;
const STEPS = [1, 2, 3, 4, 5, 6, 8];
/** Days that differ by less than this share of their size are drawn as if they differed by it: a flat line in the middle. */
const MIN_SPREAD = 0.01;

/**
 * The scale: three lines a round step apart that hold every value, the lowest on a multiple of the step. The step is
 * the smallest of 1, 2, 3, 4, 5, 6, 8 times a power of ten (in hryvnias) that fits. Zero has no place of its own:
 * the chart shows how the money moves, not how far it is from nothing.
 */
export function capitalScale(points: readonly CapitalPoint[]): CapitalScale {
  // A total that is not a number is not a value of the scale: with one the search for a step would never end.
  const values = points.map((p) => p.value).filter((v) => Number.isFinite(v));
  let lo = values.length > 0 ? Math.min(...values) : 0;
  let hi = values.length > 0 ? Math.max(...values) : 0;
  const least = Math.max(Math.abs(hi) * MIN_SPREAD, UNIT);
  if (hi - lo < least) {
    const middle = (hi + lo) / 2;
    lo = middle - least / 2;
    hi = middle + least / 2;
  }
  for (let power = UNIT; ; power *= 10) {
    for (const m of STEPS) {
      const step = m * power;
      const base = Math.floor(lo / step) * step;
      if (base + step * 2 >= hi) return { lo: base, hi: base + step * 2, step, ticks: [base, base + step, base + step * 2] };
    }
  }
}

export interface CapitalChart {
  /** Where each day stands across the width, and its height. */
  xs: number[];
  ys: number[];
  /** The line in stretches, each ending where the next begins: the server's own days, or an estimate. */
  runs: { restored: boolean; points: { x: number; y: number }[] }[];
  /** The heights of the scale's lines, lowest value first. */
  grid: number[];
}

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * The series as points. Across: the days stand by their dates from the left edge (the first) to the right edge (the
 * last); one day alone stands at the right edge. Down: the scale's highest line is `pad` under the top, its lowest
 * `pad` above the bottom. A stretch between two days is an estimate when either of them was restored.
 */
export function capitalChart(points: readonly CapitalPoint[], scale: CapitalScale, width: number, height: number, pad: number): CapitalChart {
  const y = (value: number) => pad + ((scale.hi - value) * (height - pad * 2)) / (scale.hi - scale.lo);
  const grid = scale.ticks.map(y);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || width <= 0) return { xs: [], ys: [], runs: [], grid };

  const total = daysBetween(first.date, last.date);
  const xs = points.map((p) => (total > 0 ? (width * daysBetween(first.date, p.date)) / total : width));
  const ys = points.map((p) => y(p.value));
  const runs: CapitalChart["runs"] = [];
  for (let i = 1; i < points.length; i++) {
    const restored = points[i - 1]!.restored || points[i]!.restored;
    const run = runs[runs.length - 1];
    if (run && run.restored === restored) run.points.push({ x: xs[i]!, y: ys[i]! });
    else runs.push({ restored, points: [{ x: xs[i - 1]!, y: ys[i - 1]! }, { x: xs[i]!, y: ys[i]! }] });
  }
  return { xs, ys, runs, grid };
}
