import { tokens } from "@hale/tokens";

const { space, touchMin, type } = tokens;

/**
 * The sizes of the capital screen of «Сегодня» (task К3) that both the loaded sections and `TodaySkeleton` need, so
 * nothing jumps when the data arrives. No native imports.
 */
export const CAPITAL_LAYOUT = {
  /** Above «Капитал», on top of the screen's own gap. */
  headTop: space.sm,
  /** «Капитал» over the figure. */
  labelLine: type.label.lineHeight,
  /** The figure: one line of `type.amount`. */
  figureLine: type.amount.lineHeight,
  /** The change under the figure. Its line is kept when nothing is said, so switching the period moves nothing. */
  changeLine: type.label.lineHeight,
  /** The chart's canvas. */
  chart: 132,
  /** From the canvas to the captions under it. */
  axisGap: space.xs,
  /** The captions under the chart. */
  axis: type.caption.lineHeight,
  /** The period switch. */
  periods: touchMin,
  /** One row under the chart. */
  row: 52,
} as const;
