import { useMemo, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { tokens } from "@hale/tokens";
import type { CapitalDayDto, RunwayDto } from "@hale/contracts";
import { chartLabel } from "../../capital";
import { TODAY_AT, capitalChart, capitalSeries } from "../../capitalChart";
import { shortDate } from "../../format";
import { CapitalLine } from "./CapitalLine";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, type } = tokens;

const PAD = 10;
const EDGE = 6;

/** Whole phrases, so they can be translated as they are. */
const TODAY = "сегодня";
const INCOME = "доход {date}";

/** How wide «сегодня» may be under its dot, as a share of the chart's width. */
const TODAY_CAPTION = 0.5;

/**
 * The capital chart of «Сегодня» (task К3): the past as a solid line, today's dot, and dashes to the income.
 *
 * Contract:
 * - `days` are the rows the server gave (any span); only those from `from` to `today` are drawn. `capitalSeries`
 *   says what is drawn and how the dashes come from `runway`; `capitalChart` puts it on the canvas.
 * - Under the chart: the first drawn day at the left (only with a past), «сегодня» under the dot, and where the
 *   dashes end at the right — «доход 10 дек», or just the day when no income date is known. With no forecast
 *   «сегодня» stands at the right edge; with today alone, at the left.
 * - The chart takes no touch. For VoiceOver it is one image, said in words by `chartLabel`; the captions are hidden.
 */
export function CapitalChart({ days, from, today, runway }: { days: readonly CapitalDayDto[]; from: string; today: string; runway: RunwayDto | null | undefined }) {
  const [width, setWidth] = useState(0);
  const series = useMemo(() => capitalSeries(days, from, today, runway), [days, from, today, runway]);
  const inner = Math.max(0, width - EDGE * 2);
  const chart = useMemo(() => capitalChart(series, inner, CAPITAL_LAYOUT.chart, PAD), [series, inner]);

  const now = series.past[series.past.length - 1];
  if (!now) return null;
  const first = series.past.length > 1 ? series.past[0]! : null;
  const last = series.future.length > 1 ? series.future[series.future.length - 1]! : null;
  const income = last !== null && runway?.incomeOn === last.date;
  const label = chartLabel({ from: first?.date ?? null, start: first?.value ?? null, now: now.value, endOn: last?.date ?? null, end: last?.value ?? null, income });
  const todayAt = first === null ? styles.todayLeft : last === null ? styles.todayRight : styles.todayMiddle;

  return (
    <View testID="capital-chart" accessible accessibilityRole="image" accessibilityLabel={label} style={styles.root}>
      <View testID="capital-canvas" style={styles.canvas} onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}>
        {width > 0 && <CapitalLine chart={chart} width={width} height={CAPITAL_LAYOUT.chart} edge={EDGE} />}
      </View>
      <View testID="capital-axis" style={styles.axis} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {first !== null && (
          <Text testID="capital-axis-from" style={[styles.tick, styles.left]} numberOfLines={1}>
            {shortDate(first.date, today)}
          </Text>
        )}
        <View style={todayAt}>
          <Text testID="capital-axis-today" style={styles.tick} numberOfLines={1}>
            {TODAY}
          </Text>
        </View>
        {last !== null && (
          <Text testID="capital-axis-end" style={[styles.tick, styles.right]} numberOfLines={1}>
            {income ? INCOME.replace("{date}", shortDate(last.date, today)) : shortDate(last.date, today)}
          </Text>
        )}
      </View>
    </View>
  );
}

const pct = (share: number): `${number}%` => `${share * 100}%`;

const styles = StyleSheet.create({
  root: { gap: CAPITAL_LAYOUT.axisGap },
  // The canvas reaches past the section's edges by the room today's dot needs at an edge, so the line itself starts
  // and ends where the texts above and below do.
  canvas: { height: CAPITAL_LAYOUT.chart, marginHorizontal: -EDGE },
  axis: { height: CAPITAL_LAYOUT.axis },
  tick: { ...type.caption, color: color.fg.subtle, fontVariant: ["tabular-nums"] },
  left: { position: "absolute", left: 0 },
  right: { position: "absolute", right: 0 },
  // Centred under the dot, which stands `TODAY_AT` of the way across.
  todayMiddle: { position: "absolute", left: pct(TODAY_AT - TODAY_CAPTION / 2), width: pct(TODAY_CAPTION), alignItems: "center" },
  todayLeft: { position: "absolute", left: 0 },
  todayRight: { position: "absolute", right: 0 },
});
