import { useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { tokens } from "@hale/tokens";
import type { CapitalDayDto } from "@hale/contracts";
import { chartLabel, compactMoney, pointNote } from "../../capital";
import { capitalChart, capitalScale, capitalSeries } from "../../capitalChart";
import { formatMoney, shortDate } from "../../format";
import { CHART_TEXT_MAX, chartTextScale, nearestDay } from "../../runwayChart";
import { runwayGesture, type RunwayGesture } from "../../runwayGesture";
import { CapitalLine } from "./CapitalLine";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, radius, space, type } = tokens;

const PAD = 12;
const EDGE = 10;
/** The touched day's note: wide enough for «28 ноя · оценка» and for a long sum. */
const TIP_WIDTH = 136;
const TIP_GAP = 10;

/**
 * The chart of «Обзор» (task К3): a silver line over quiet lines of the scale, a sage dot on the last day.
 *
 * Contract:
 * - `days` are the rows the server gave (any span); only those from `from` to `to` are drawn, as `capitalSeries`
 *   says. `to` is the day of the figure over the chart: the line ends there. There is no forecast.
 * - Left of the line, the scale's three captions («216 тыс.»); under it, the first and the last drawn day as dates —
 *   never the word «сегодня», so a line that ends on an earlier day says which.
 * - A day restored from the operations (К2) is an estimate: its stretch of the line is drawn thinner and dimmer,
 *   and its note says «оценка».
 * - A finger on the chart shows the nearest day that has a row: a thin upright, a dot and a small note with the date
 *   and the sum. Lifting the finger puts it away. The touch is read as on the runway's chart (`runwayGesture`):
 *   sideways it moves along the days and holds the touch; up or down it belongs to the page, which scrolls and
 *   pulls to refresh over the chart as anywhere, and the note goes away.
 * - For VoiceOver the chart is one image said in words by `chartLabel`; the captions and the note are hidden.
 * - The captions and the note grow with the system's text size up to `CHART_TEXT_MAX` (task Н6), and the scale's
 *   column, the dates' line and the note grow with them, so a caption still stands whole in its place.
 */
export function CapitalChart({ days, from, to }: { days: readonly CapitalDayDto[]; from: string; to: string }) {
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  // How much larger the captions are drawn than the sizes of `CAPITAL_LAYOUT` (Н6).
  const k = chartTextScale(useWindowDimensions().fontScale);
  const tipWidth = TIP_WIDTH * k;
  const tipHeight = 2 * space.sm + (type.caption.lineHeight + type.label.lineHeight) * k;
  const scaleWidth = CAPITAL_LAYOUT.scale * k;
  const touched = useRef<number | null>(null);
  const gesture = useRef<{ x: number; y: number; kind: RunwayGesture } | null>(null);
  const points = useMemo(() => capitalSeries(days, from, to), [days, from, to]);
  const scale = useMemo(() => capitalScale(points), [points]);
  const inner = Math.max(0, width - EDGE * 2);
  const chart = useMemo(() => capitalChart(points, scale, inner, CAPITAL_LAYOUT.chart, PAD), [points, scale, inner]);

  const last = points[points.length - 1];
  if (!last) return null;
  const first = points.length > 1 ? points[0]! : null;
  const label = chartLabel({ from: first?.date ?? null, start: first?.value ?? null, to: last.date, now: last.value, estimate: points.some((p) => p.restored) });

  const dayAt = (e: GestureResponderEvent) => (chart.xs.length > 0 ? nearestDay(chart.xs, e.nativeEvent.locationX - EDGE) : null);
  const show = (day: number | null) => {
    if (day === touched.current) return;
    touched.current = day;
    setSelected(day);
  };
  const onGrant = (e: GestureResponderEvent) => {
    gesture.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, kind: "wait" };
    show(dayAt(e));
  };
  const onMove = (e: GestureResponderEvent) => {
    const g = gesture.current;
    if (g === null || g.kind === "scroll") return;
    if (g.kind === "wait") {
      const kind = runwayGesture(e.nativeEvent.pageX - g.x, e.nativeEvent.pageY - g.y);
      if (kind === "wait") return;
      g.kind = kind;
      // The page takes it to scroll or pull: the note goes away.
      if (kind === "scroll") return show(null);
    }
    show(dayAt(e));
  };
  const onEnd = () => {
    gesture.current = null;
    show(null);
  };

  const point = selected === null ? undefined : points[selected];
  const tip =
    point && selected !== null && chart.xs[selected] !== undefined
      ? {
          left: Math.min(Math.max(0, EDGE + chart.xs[selected]! - tipWidth / 2), Math.max(0, width - tipWidth)),
          // Over the day's dot; under it when there is no room above.
          top: chart.ys[selected]! - TIP_GAP - tipHeight >= 0 ? chart.ys[selected]! - TIP_GAP - tipHeight : chart.ys[selected]! + TIP_GAP,
          width: tipWidth,
          height: tipHeight,
        }
      : null;

  return (
    <View testID="capital-chart" accessible accessibilityRole="image" accessibilityLabel={label} style={styles.root}>
      <View style={styles.plot}>
        <View testID="capital-scale" style={[styles.scale, { width: scaleWidth }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {scale.ticks.map((tick, i) => (
            <Text key={tick} style={[styles.tick, styles.scaleTick, { top: chart.grid[i]! - (type.caption.lineHeight * k) / 2 }]} numberOfLines={1} maxFontSizeMultiplier={CHART_TEXT_MAX}>
              {compactMoney(tick, scale.step)}
            </Text>
          ))}
        </View>
        <View
          testID="capital-canvas"
          style={styles.canvas}
          onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}
          onStartShouldSetResponder={() => true}
          onResponderGrant={onGrant}
          onResponderMove={onMove}
          onResponderTerminationRequest={() => gesture.current?.kind !== "scrub"}
          onResponderTerminate={onEnd}
          onResponderRelease={onEnd}
        >
          {width > 0 && <CapitalLine chart={chart} width={width} height={CAPITAL_LAYOUT.chart} edge={EDGE} selected={selected} />}
          {tip && point && (
            <View testID="capital-tip" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.tip, tip]}>
              <Text testID="capital-tip-date" style={styles.tipDate} numberOfLines={1} maxFontSizeMultiplier={CHART_TEXT_MAX}>
                {pointNote(point.date, point.restored)}
              </Text>
              <Text testID="capital-tip-sum" style={styles.tipSum} numberOfLines={1} maxFontSizeMultiplier={CHART_TEXT_MAX}>
                {formatMoney(point.value)}
              </Text>
            </View>
          )}
        </View>
      </View>
      <View
        testID="capital-axis"
        style={[styles.axis, { height: CAPITAL_LAYOUT.axis * k, marginLeft: scaleWidth + EDGE }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {/* With one day alone there is no first date: the day stands at the right end. */}
        <Text testID="capital-axis-from" style={styles.tick} numberOfLines={1} maxFontSizeMultiplier={CHART_TEXT_MAX}>
          {first ? shortDate(first.date, last.date) : ""}
        </Text>
        <Text testID="capital-axis-to" style={styles.tick} numberOfLines={1} maxFontSizeMultiplier={CHART_TEXT_MAX}>
          {shortDate(last.date)}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: CAPITAL_LAYOUT.axisGap },
  plot: { flexDirection: "row" },
  scale: { height: CAPITAL_LAYOUT.chart },
  scaleTick: { position: "absolute", left: 0 },
  canvas: { flex: 1, height: CAPITAL_LAYOUT.chart },
  // The dates stand under the ends of the line: past the scale's column, and in by the room the end dots need.
  axis: { marginRight: EDGE, flexDirection: "row", justifyContent: "space-between" },
  tick: { ...type.caption, color: color.fg.subtle, fontVariant: ["tabular-nums"] },
  // A small solid note over the chart; it takes no touch.
  tip: { position: "absolute", paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: color.surface.raised },
  tipDate: { ...type.caption, color: color.fg.muted, fontVariant: ["tabular-nums"] },
  tipSum: { ...type.label, color: color.fg.strong, fontVariant: ["tabular-nums"] },
});
