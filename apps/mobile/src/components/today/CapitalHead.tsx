import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import { headLabel, headTitle, type ChangeLine } from "../../capital";
import { AMOUNT_SPACE, moneyParts } from "../../format";
import { Icon } from "../Icon";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, space, type } = tokens;

/** A whole phrase, so it can be translated as it is. */
const HINT = "Открывает состав суммы";

/**
 * The head of «Обзор» (task К3): «Мои деньги» with a quiet chevron, the total, and under it how it changed over the
 * chosen period. Not a card: it stands on the screen itself.
 *
 * Contract:
 * - `total` is the server's total of a day, in kopecks, shown as it is; below zero it gets a real minus. The sign
 *   «₴» stands after the number, smaller and quieter, on the number's baseline (task Ф1).
 * - `on` is that day when it is not the day the screen shows (no fresh row yet): the title then reads «Мои деньги на
 *   2 ноя», so an earlier figure is never taken for the day's. Null when the figure is the day's own.
 * - `estimate`: the figure's row was restored from the operations (К2), not seen by the server on its day; the title
 *   says «оценка».
 * - `change` is the line under the figure, or null when there is nothing to compare with: then nothing is written,
 *   and the line keeps its height so the chart does not move when the period is switched.
 * - A rise is sage, a fall is the plain quiet text. Nothing here is red or sand.
 * - The whole head is one button that calls `onOpenParts` («Из чего состоит»), named with the figure and the change.
 * - The figure is one line: a long amount is drawn smaller, never cut.
 */
export function CapitalHead({
  total,
  on = null,
  estimate = false,
  change,
  onOpenParts,
}: {
  total: number;
  on?: string | null;
  estimate?: boolean;
  change: ChangeLine | null;
  onOpenParts: () => void;
}) {
  const figure = moneyParts(total);
  return (
    <Pressable testID="capital-head" accessibilityRole="button" accessibilityLabel={headLabel(total, change, on, estimate)} accessibilityHint={HINT} onPress={onOpenParts} style={styles.head}>
      <View style={styles.titleRow}>
        <Text testID="capital-title" style={styles.label}>
          {headTitle(on, estimate)}
        </Text>
        <Icon name="chevron" color={color.fg.subtle} size={14} />
      </View>
      <Text testID="capital-total" style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
        {figure.number}
        <Text style={styles.sign}>
          {AMOUNT_SPACE}
          {figure.sign}
        </Text>
      </Text>
      <Text testID="capital-change" style={styles.change} numberOfLines={1}>
        {change && (
          // The period's whole phrase, with the amount drawn in its place.
          <>
            {before(change)}
            <Text testID="capital-change-amount" style={change.up ? styles.up : undefined}>
              {change.amount}
            </Text>
            {after(change)}
          </>
        )}
      </Text>
    </Pressable>
  );
}

const SUM = "{sum}";
const before = (change: ChangeLine) => change.template.slice(0, Math.max(0, change.template.indexOf(SUM)));
const after = (change: ChangeLine) => change.template.slice(change.template.indexOf(SUM) + SUM.length);

const styles = StyleSheet.create({
  head: { marginTop: CAPITAL_LAYOUT.headTop },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: CAPITAL_LAYOUT.labelLine },
  label: { ...type.body, color: color.fg.muted },
  amount: { ...type.hero, color: color.fg.strong, fontVariant: ["tabular-nums"] },
  // After the figure, on its baseline. The space before it is in its own half size: that is the gap.
  sign: { fontSize: type.hero.fontSize / 2, color: color.fg.subtle },
  change: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"], minHeight: CAPITAL_LAYOUT.changeLine },
  up: { color: color.accent.signal },
});
