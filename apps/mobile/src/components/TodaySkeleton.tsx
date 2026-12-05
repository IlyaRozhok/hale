import { StyleSheet, View } from "react-native";
import { tokens } from "@hale/tokens";
import { ARC, ARC_HEIGHT, ARC_WIDTH } from "../metal/arc";
import { LAYOUT } from "./layout";

const { color, radius, space, touchMin, type } = tokens;

/*
 * The loaded sections keep their sizes as closed constants, so the numbers are repeated here (task ЧЛ3а). Each names
 * its source: when one changes there, change it here and in `TodaySkeleton.test.tsx`.
 */
/** `SECTION_GAP` in `components/today/LimitCard.tsx` and `components/today/TodayTabs.tsx`: one section to the next. */
const SECTION_GAP = 26;
/** `ARC_TO_HEADING` in `components/today/LimitCard.tsx`: the arc's top to the heading inside it. */
const ARC_TO_HEADING = 42;
/** `HEIGHT` in `components/Runway.tsx`: the chart. */
const RUNWAY_HEIGHT = 112;
/** `FIGURE_LINE` in `components/today/PanelFigure.tsx`: the first line of a tab's panel. */
const FIGURE_LINE = 32;

/**
 * Today while it loads for the first time. Same geometry as the loaded screen on an ordinary day, so nothing jumps
 * when data arrives: the header's row, the limit (the arc with the label and the figure inside it), the tab row and
 * one panel — «До дохода», the tab the screen opens on (the figure's line and the chart; task Н1б).
 *
 * No place is kept for a line under the sum (task Н1г): since Н1в an ordinary day has none. On a day with an action
 * line or an observation (`DayPhraseRow`) the loaded screen is taller by that row (`touchMin` and the screen's gap),
 * so the tab row moves down by it when the data arrives; that is accepted.
 *
 * Contract: no card and no fill but the bars themselves — the loaded sections stand on the screen with none. Each
 * block is a box as tall as the text line it stands for, with a lower bar in the middle of it. The panel is sized
 * for a calm day (the figure and the chart, no plan's row and no pace line); the other tabs' panels have no
 * placeholder. `testID="today-skeleton"` and the «Загрузка» label are what the screen's tests and VoiceOver use.
 */
export function TodaySkeleton() {
  return (
    <View testID="today-skeleton" style={styles.root} accessibilityLabel="Загрузка">
      {/* The header shows no date (Н1а) and its buttons come with the data: the row only keeps its height. */}
      <View testID="skeleton-header" style={styles.header} />
      <View testID="skeleton-limit" style={styles.limit}>
        <View testID="skeleton-limit-dial" style={styles.limitDial}>
          {/* The arc with no canvas: a ring cut off under its two ends. */}
          <View style={styles.limitArcBox}>
            <View testID="skeleton-limit-arc" style={styles.limitArc} />
          </View>
          <View testID="skeleton-limit-label" style={styles.limitLabel}>
            <Bar width={120} height={14} />
          </View>
          <View testID="skeleton-limit-figure" style={styles.limitFigure}>
            <Bar width={160} height={44} />
          </View>
        </View>
      </View>
      {/* Three words, as on most days; the loaded row may have fewer. */}
      <View testID="skeleton-tabs" style={styles.tabs}>
        <Bar width={76} height={12} />
        <Bar width={64} height={12} />
        <Bar width={58} height={12} />
      </View>
      <View testID="skeleton-until-income">
        <View testID="skeleton-until-figure" style={styles.untilFigure}>
          <Bar width={120} height={22} />
          <Bar width={96} height={12} />
        </View>
        <View testID="skeleton-until-chart" style={[styles.bar, styles.untilChart]} />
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
  // `styles.section` in `LimitCard.tsx`.
  limit: { marginTop: SECTION_GAP - space.md, marginBottom: SECTION_GAP - space.md, alignItems: "center" },
  // `styles.dial` and `styles.inside` in `LimitCard.tsx`: the arc's canvas, the texts centred in it.
  limitDial: { width: ARC_WIDTH, height: ARC_HEIGHT, paddingTop: ARC.pad + ARC_TO_HEADING, alignItems: "center" },
  // The canvas of `metal/LimitArc.tsx` without the room under the arc's ends: what is below them is cut off.
  limitArcBox: { position: "absolute", top: 0, left: 0, width: ARC_WIDTH, height: ARC_HEIGHT - ARC.pad, overflow: "hidden" },
  limitArc: {
    position: "absolute",
    top: ARC.pad,
    left: ARC.pad,
    width: ARC.radius * 2,
    height: ARC.radius * 2,
    borderRadius: ARC.radius,
    borderWidth: ARC.stroke,
    borderColor: color.skeleton,
  },
  // `styles.eyebrow` in `LimitCard.tsx`.
  limitLabel: { height: LAYOUT.eyebrow + 4, justifyContent: "center" },
  // `styles.figure` and `styles.amount` in `LimitCard.tsx`: one line of `type.hero`.
  limitFigure: { marginTop: space.xs, height: type.hero.lineHeight, justifyContent: "center" },
  // `styles.row` and `styles.tab` in `components/today/TodayTabs.tsx`: `SECTION_GAP` above, the words `space.xl` apart, each `touchMin` tall.
  tabs: { marginTop: SECTION_GAP - space.md, height: touchMin, flexDirection: "row", alignItems: "center", columnGap: space.xl },
  // `styles.row` in `components/today/PanelFigure.tsx`: the figure at the left, the caption at the right.
  untilFigure: { height: FIGURE_LINE, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  // `styles.section` in `UntilIncomeCard.tsx` (gap `space.sm`), then the chart of `Runway.tsx`; nothing under it.
  untilChart: { marginTop: space.sm, height: RUNWAY_HEIGHT },
});
