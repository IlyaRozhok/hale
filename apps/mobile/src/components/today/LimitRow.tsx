import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { DailyStateDto } from "@hale/contracts";
import { formatMoney } from "../../format";
import { Icon } from "../Icon";
import { limitHint, limitLabel, spentWithoutLimit } from "./LimitCard";

const { color, space, touchMin, type } = tokens;

/**
 * The day's limit on the capital screen (task К3): one quiet row at the end of the «До дохода» sheet. The limit is no
 * longer the screen's main figure, but nothing it said or led to is lost: the row writes the sentence the arc was
 * read by (`limitLabel`: what is left and of how much, tomorrow's limit, the new limit, or why there is none) and
 * opens what the arc opened.
 *
 * Contract: always drawn, on every day — it is the stable way to «Как посчитан лимит» and the calendar. It calls
 * `onOpenParts` when the screen gives it and there is a limit, and `onOpenCalendar` otherwise, exactly as the arc
 * (`LimitCard`); with «Как посчитан лимит» the calendar opens from that sheet's last row. On a day with no limit what
 * was spent stands under the sentence. `streak` only extends the accessibility hint. Quiet text; nothing is sand or red.
 */
export function LimitRow({ state, streak, onOpenCalendar, onOpenParts }: { state: DailyStateDto; streak: number; onOpenCalendar: () => void; onOpenParts?: () => void }) {
  const openParts = state.dailyLimit > 0 ? onOpenParts : undefined;
  const text = limitLabel(state);
  const spent = spentWithoutLimit(state);
  return (
    <Pressable
      testID="limit-row"
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint={limitHint(openParts !== undefined, streak)}
      onPress={openParts ?? onOpenCalendar}
      style={styles.row}
    >
      <View style={styles.texts}>
        <Text style={styles.text}>{text}</Text>
        {spent > 0 && <Text style={styles.text}>Потрачено {formatMoney(spent)}</Text>}
      </View>
      <Icon name="chevron" color={color.list.chevron} size={14} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touchMin, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.xs },
  texts: { flex: 1 },
  text: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"] },
});
