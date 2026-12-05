import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { tokens } from "@hale/tokens";
import type { InsightsMonthDto } from "@hale/contracts";
import { ENTRANCE } from "../../entrance";
import { formatMoney } from "../../format";
import type { CategoryList } from "../../labels";
import { monthSection } from "../../monthSection";
import { Wipe } from "../Entrance";
import { PanelFigure } from "./PanelFigure";

const { color, space, touchMin, type } = tokens;

/** Whole phrases, so they can be translated as they are. */
const CAPTION = "потрачено";
const SUM_LABEL = "{month}. Потрачено {sum}.";
const ROW_LABEL = "{name}, {sum}.";

/** How many shares are named under the bar; the rest are in «Итоги», one touch away. */
const NAMED = 2;

/**
 * The month's tab of «Сегодня» (tasks ЧЛ7, Н1б): the month at a glance. Not a card: it stands on the screen itself,
 * under the tab row.
 *
 * Contract:
 * - `monthSection` decides what is shown: the sum and which categories are shares (none at or below zero, so no
 *   «Возвраты»). While «Итоги» load, after a failed request, from an older server and in a month with nothing spent,
 *   nothing is drawn.
 * - One figure — the month's sum, the same «Итоги» show — one bar of the shares, and the two largest shares as plain
 *   rows: a dot of the share's colour, the name, the amount. No average, no comparison with the month before, no
 *   arrows and no choosing of a share: all of that is in «Итоги».
 * - With `onOpenInsights` the whole panel is one button that calls it; without it the panel is plain, read as one.
 * - One accent, the sage in five steps. Nothing here is sand or red.
 * - `entrance` is the section's own entrance key (task ЧЛ8; 0 or absent — no motion): with a new one the sum counts
 *   up to its amount and the bar grows from the left. The sum itself is laid out and read aloud from the first frame.
 */
export function MonthSection({
  insights,
  categories,
  onOpenInsights,
  entrance = 0,
}: {
  /** `GET /insights/month` for the current month: undefined while loading or after an error, null from an older server. */
  insights: InsightsMonthDto | null | undefined;
  categories: CategoryList;
  onOpenInsights?: () => void;
  entrance?: number;
}) {
  const month = monthSection(insights, categories);
  // The bar is never wider than the screen: its window travels that far, so it starts wholly covered.
  const screen = useWindowDimensions().width;
  if (!month) return null;
  const named = month.shares.slice(0, NAMED);
  const last = month.shares.length - 1;
  const label = [
    SUM_LABEL.replace("{month}", month.title).replace("{sum}", formatMoney(month.total)),
    ...named.map((s) => ROW_LABEL.replace("{name}", s.name).replace("{sum}", formatMoney(s.amount))),
  ].join(" ");
  const body = (
    <>
      <PanelFigure amount={month.total} caption={CAPTION} play={entrance} countTestID="month-count" />
      <Wipe testID="month-bar" play={entrance} ms={ENTRANCE.barMs} span={screen} style={styles.barWindow} innerStyle={styles.bar}>
        {month.shares.map((s, i) => (
          <View
            key={s.key}
            testID={`month-strip-${s.key}`}
            style={[styles.strip, { flexGrow: s.amount, backgroundColor: color.data.shares[i] }, i === 0 && styles.stripFirst, i === last && styles.stripLast]}
          />
        ))}
      </Wipe>
      <View>
        {named.map((s, i) => (
          <View key={s.key} testID={`month-row-${s.key}`} style={[styles.item, i > 0 && styles.divided]}>
            <View testID={`month-dot-${s.key}`} style={[styles.dot, { backgroundColor: color.data.shares[i] }]} />
            <Text style={styles.name} numberOfLines={1}>
              {s.name}
            </Text>
            {/* The sum never gives way and is never cut: only the name shrinks. */}
            <Text style={styles.amount}>{formatMoney(s.amount)}</Text>
          </View>
        ))}
      </View>
    </>
  );
  return onOpenInsights ? (
    <Pressable testID="month-section" accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Открывает итоги" onPress={onOpenInsights} style={styles.section}>
      {body}
    </Pressable>
  ) : (
    <View testID="month-section" accessible accessibilityLabel={label} style={styles.section}>
      {body}
    </View>
  );
}

const STRIP = 6;
const STRIP_RADIUS = 3;

const styles = StyleSheet.create({
  section: { gap: space.xs },
  barWindow: { marginTop: space.sm, marginBottom: space.xs },
  bar: { flexDirection: "row", gap: 2 },
  strip: { flexBasis: 0, flexShrink: 1, minWidth: 3, height: STRIP },
  stripFirst: { borderTopLeftRadius: STRIP_RADIUS, borderBottomLeftRadius: STRIP_RADIUS },
  stripLast: { borderTopRightRadius: STRIP_RADIUS, borderBottomRightRadius: STRIP_RADIUS },
  item: { minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { ...type.label, fontSize: 15, fontWeight: "400", color: color.fg.default, flex: 1 },
  amount: { ...type.label, fontSize: 15, fontWeight: "400", color: color.fg.default, fontVariant: ["tabular-nums"], flexShrink: 0 },
});
