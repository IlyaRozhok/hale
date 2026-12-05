import { Pressable, StyleSheet, Text } from "react-native";
import { tokens } from "@hale/tokens";
import { CAPITAL, headLabel, type ChangeLine } from "../../capital";
import { formatMoney } from "../../format";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, type } = tokens;

/** Whole phrases, so they can be translated as they are. */
const HINT = "Открывает состав суммы";

/**
 * The head of the capital screen (task К3): «Капитал», the day's total, and under it how it changed over the chosen
 * period. Not a card: it stands on the screen itself.
 *
 * Contract:
 * - `total` is the server's total of the day, in kopecks, shown as it is; below zero it gets a real minus.
 * - `change` is the line under the figure, or null when there is nothing to compare with: then nothing is written,
 *   and the line keeps its height so the chart does not move when the period is switched.
 * - A rise is sage, a fall is the plain quiet text. Nothing here is red or sand.
 * - The whole head is one button that calls `onOpenParts` («Из чего состоит»), named with the figure and the change.
 * - The figure is one line: a long amount is drawn smaller, never cut.
 */
export function CapitalHead({ total, change, onOpenParts }: { total: number; change: ChangeLine | null; onOpenParts: () => void }) {
  const figure = formatMoney(total);
  const minus = figure.startsWith("−");
  return (
    <Pressable
      testID="capital-head"
      accessibilityRole="button"
      accessibilityLabel={headLabel(total, change)}
      accessibilityHint={HINT}
      onPress={onOpenParts}
      style={styles.head}
    >
      <Text style={styles.label}>{CAPITAL}</Text>
      <Text testID="capital-total" style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
        {minus && "−"}
        <Text style={styles.sign}>₴</Text>
        {figure.slice(minus ? 2 : 1)}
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
  label: { ...type.label, fontWeight: "400", color: color.fg.muted },
  amount: { ...type.amount, color: color.fg.strong, fontVariant: ["tabular-nums"] },
  // Its own spacing is the small gap between the sign and the figure.
  sign: { fontSize: type.amount.fontSize / 2, letterSpacing: 3, color: color.fg.subtle },
  change: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"], minHeight: CAPITAL_LAYOUT.changeLine },
  up: { color: color.accent.signal },
});
