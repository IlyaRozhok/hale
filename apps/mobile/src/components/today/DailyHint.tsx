import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import { formatMoney } from "../../format";
import { Icon } from "../Icon";

const { color, space, touchMin, type } = tokens;

/** Whole phrases, so they can be translated as they are. */
const A_DAY = "около {sum} в день";
const HINT = "Открывает расчёт лимита";

/**
 * The day's amount as a hint (task К3): «около ₴2,000 в день», at the end of the «До дохода» sheet of the capital
 * screen. It is no longer the screen's main figure.
 *
 * Contract: `dailyLimit` is the server's limit of the day in kopecks, shown as it is; with none (zero or below)
 * nothing is drawn. With `onOpenLimit` the line is a button with a quiet chevron that calls it — the screen opens
 * «Как посчитан лимит» — otherwise it is plain text. Quiet text; nothing here is sand or red.
 */
export function DailyHint({ dailyLimit, onOpenLimit }: { dailyLimit: number; onOpenLimit?: () => void }) {
  if (!(dailyLimit > 0)) return null;
  const text = A_DAY.replace("{sum}", formatMoney(dailyLimit));
  return onOpenLimit ? (
    <Pressable testID="daily-hint" accessibilityRole="button" accessibilityLabel={text} accessibilityHint={HINT} onPress={onOpenLimit} style={styles.row}>
      <Text style={styles.text}>{text}</Text>
      <Icon name="chevron" color={color.list.chevron} size={14} />
    </Pressable>
  ) : (
    <View testID="daily-hint" style={styles.row}>
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: space.md },
  text: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"], flex: 1 },
});
