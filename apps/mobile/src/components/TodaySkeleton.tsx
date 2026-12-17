import { StyleSheet, View, useWindowDimensions } from "react-native";
import { tokens } from "@hale/tokens";
import { CAPITAL_LAYOUT } from "./today/capitalLayout";
import { chartTextScale } from "../runwayChart";

const { color, radius, space, touchMin } = tokens;

/** The rows under the chart on most days: the reserve, the payments, the month. The loaded screen may have fewer. */
const ROWS = 3;

/**
 * «Обзор» while it loads for the first time. Same geometry as the loaded capital screen (task К3) on an ordinary day,
 * so nothing jumps when the data arrives: the header's row, «Мои деньги» with the figure and the line of its change,
 * the chart with the dates under it, the period switch and three rows. The sizes are `CAPITAL_LAYOUT`, the ones
 * the loaded sections use.
 *
 * No place is kept for the line of action (`DayPhraseRow`): an ordinary day has none. On a day with one the rows
 * move down by it when the data arrives; that is accepted (task Н1г).
 *
 * With a server that has no capital yet the loaded screen is the older one (the limit's arc and the tabs) and does
 * not match this skeleton; that lasts until that server is updated and is accepted.
 *
 * Contract: no card and no fill but the bars themselves — the loaded sections stand on the screen with none. Each
 * block is a box as tall as what it stands for, with a lower bar in it. `testID="today-skeleton"` and the «Загрузка»
 * label are what the screen's tests and VoiceOver use.
 */
export function TodaySkeleton() {
  // The dates under the chart grow with the system text up to a bound (Н6); their line here grows with them.
  const axis = CAPITAL_LAYOUT.axis * chartTextScale(useWindowDimensions().fontScale);
  return (
    <View testID="today-skeleton" style={styles.root} accessibilityLabel="Загрузка">
      {/* The header shows no date (Н1а) and its buttons come with the data: the row only keeps its height. */}
      <View testID="skeleton-header" style={styles.header} />
      <View testID="skeleton-capital" style={styles.capital}>
        <View testID="skeleton-capital-label" style={styles.label}>
          <Bar width={96} height={12} />
        </View>
        <View testID="skeleton-capital-figure" style={styles.figure}>
          <Bar width={220} height={44} />
        </View>
        <View testID="skeleton-capital-change" style={styles.change}>
          <Bar width={132} height={12} />
        </View>
      </View>
      <View testID="skeleton-chart">
        <View testID="skeleton-chart-canvas" style={[styles.bar, styles.canvas]} />
        <View testID="skeleton-chart-axis" style={[styles.axis, { height: axis }]}>
          <Bar width={36} height={10} />
          <Bar width={72} height={10} />
        </View>
      </View>
      <View testID="skeleton-periods" style={styles.periods}>
        <Bar width={208} height={32} />
      </View>
      <View testID="skeleton-rows">
        {Array.from({ length: ROWS }, (_, i) => (
          <View key={i} testID="skeleton-row" style={styles.row}>
            <Bar width={148} height={14} />
            <Bar width={64} height={14} />
          </View>
        ))}
      </View>
    </View>
  );
}

function Bar({ width, height }: { width: number; height: number }) {
  return <View testID="skeleton-bar" style={[styles.bar, { width, height }]} />;
}

const styles = StyleSheet.create({
  // `styles.content` in `screens/Today.tsx`: the screen puts `space.md` between its rows.
  root: { gap: space.md },
  // `TodayHeader`: the row is as tall as its `touchMin` buttons.
  header: { minHeight: touchMin },
  bar: { backgroundColor: color.skeleton, borderRadius: radius.md },
  // `CapitalHead.tsx`: the label, the figure and the change, one under another at the left.
  capital: { marginTop: CAPITAL_LAYOUT.headTop },
  label: { height: CAPITAL_LAYOUT.labelLine, justifyContent: "center" },
  figure: { height: CAPITAL_LAYOUT.figureLine, justifyContent: "center" },
  change: { height: CAPITAL_LAYOUT.changeLine, justifyContent: "center" },
  // `CapitalChart.tsx`: the canvas, then the captions.
  canvas: { height: CAPITAL_LAYOUT.chart },
  axis: { marginTop: CAPITAL_LAYOUT.axisGap, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  // `PeriodSwitch.tsx`: the control at the left of a row `touchMin` tall.
  periods: { height: CAPITAL_LAYOUT.periods, flexDirection: "row", alignItems: "center" },
  // `CapitalRows.tsx`: the name at the left, the figure at the right.
  row: { height: CAPITAL_LAYOUT.row, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
});
