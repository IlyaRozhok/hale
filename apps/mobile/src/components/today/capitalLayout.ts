import { tokens } from "@hale/tokens";

const { space, touchMin, type } = tokens;

/**
 * The sizes of «Обзор» (task К3) that both the loaded sections and `TodaySkeleton` need, so nothing jumps when the
 * data arrives. No native imports.
 */
export const CAPITAL_LAYOUT = {
  /** Above «Мои деньги», on top of the screen's own gap. */
  headTop: space.sm,
  /** «Мои деньги» over the figure. */
  labelLine: type.body.lineHeight,
  /** The figure: one line of `type.hero`. */
  figureLine: type.hero.lineHeight,
  /** The change under the figure. Its line is kept when nothing is said, so switching the period moves nothing. */
  changeLine: type.label.lineHeight,
  /** The chart's canvas. */
  chart: 180,
  /** The column of the scale's captions, left of the canvas: room for ten characters of `type.caption` («−98.76 млн»). */
  scale: 76,
  /** From the canvas to the dates under it. */
  axisGap: space.xs,
  /** The dates under the chart. */
  axis: type.caption.lineHeight,
  /** The period switch. */
  periods: touchMin,
  /** One row under the chart, with its second line. */
  row: 64,
} as const;
