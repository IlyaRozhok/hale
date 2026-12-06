import { StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import { AMOUNT_SPACE, moneyParts } from "../../format";
import { useCountUp } from "../../useEntrance";

const { color, space, type } = tokens;

/**
 * The first line of a tab's panel on «Сегодня» (task Н1б): one figure at the left, with a quiet «₴» after it as the
 * day's limit has it (task Ф1), and a short caption at the right. The three panels start with the same line, so switching tabs
 * changes the figure, not the shape.
 *
 * Contract:
 * - `amount` is kopecks, shown as it is: the panel decides what it means and gives the caption as a whole phrase.
 * - `sand` paints the figure sand (a shortage); the caption stays quiet. Nothing here is red.
 * - With `label` the line is one thing for VoiceOver, read as that label; without it the panel around reads it.
 *   `header` gives that one thing the role of a header.
 * - `play` is an entrance key (task ЧЛ8; 0 or absent — no motion): with a new one the figure counts up to its
 *   amount. The amount itself is laid out and read aloud from the first frame — the counting figure is drawn over
 *   it, out of the flow, under `countTestID`. The count sets state on every frame for 0.9 s, and only this line is
 *   drawn again then (ЧЛ8а).
 * - The figure never gives way and is never cut: at a large text size the caption wraps.
 */
export function PanelFigure({
  amount,
  caption,
  sand = false,
  label,
  header = false,
  play = 0,
  countTestID,
}: {
  amount: number;
  caption: string;
  sand?: boolean;
  label?: string;
  header?: boolean;
  play?: number;
  countTestID?: string;
}) {
  const counted = useCountUp(amount, play);
  const sum = moneyParts(amount);
  const counting = counted === null ? null : moneyParts(counted);
  return (
    <View testID="panel-figure" accessible={label !== undefined} accessibilityRole={header ? "header" : undefined} accessibilityLabel={label} style={styles.row}>
      <Text style={[styles.sum, sand && styles.sand, counting !== null && styles.clear]}>
        {sum.number}
        <Text style={[styles.sign, sand && styles.sand, counting !== null && styles.clear]}>
          {AMOUNT_SPACE}
          {sum.sign}
        </Text>
      </Text>
      {counting !== null && (
        <Text testID={countTestID} style={[styles.sum, styles.count]} numberOfLines={1}>
          {counting.number}
          <Text style={styles.sign}>
            {AMOUNT_SPACE}
            {counting.sign}
          </Text>
        </Text>
      )}
      <Text style={styles.caption}>{caption}</Text>
    </View>
  );
}

/** The figure's line; `TodaySkeleton.tsx` repeats its height. */
const FIGURE_LINE = 32;

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: space.md },
  sum: { fontSize: 26, lineHeight: FIGURE_LINE, fontWeight: "500", letterSpacing: -0.5, color: color.fg.default, fontVariant: ["tabular-nums"], flexShrink: 0 },
  // After the figure, on its baseline. The space before it is in its own small size: that is the gap.
  sign: { fontSize: 14, color: color.fg.subtle },
  sand: { color: color.limit.low },
  clear: { color: "transparent" },
  // The figure is the tallest thing in its row and stands at the row's left top: the count is drawn right over it.
  count: { position: "absolute", left: 0, top: 0 },
  caption: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"], flexShrink: 1, textAlign: "right" },
});
