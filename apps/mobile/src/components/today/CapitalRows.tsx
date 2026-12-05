import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { CapitalRow, CapitalRowKey } from "../../capital";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, space, type } = tokens;

/** A whole phrase, so it can be translated as it is. */
const HINT = "Открывает подробности";

/**
 * The rows under the capital chart (task К3): a name at the left, a figure at the right, a hairline between rows.
 * Not a card: the rows stand on the screen itself.
 *
 * Contract: `capitalRows` decides which rows there are and what they say; with none nothing is drawn. Each row is a
 * button, read aloud as one thing, that calls `onOpen` with its key — the screen opens that section in a sheet.
 * A shortage's figure is sand; nothing here is red.
 */
export function CapitalRows({ rows, onOpen }: { rows: readonly CapitalRow[]; onOpen: (key: CapitalRowKey) => void }) {
  if (rows.length === 0) return null;
  return (
    <View testID="capital-rows">
      {rows.map((row, i) => (
        <Pressable
          key={row.key}
          testID={`capital-row-${row.key}`}
          accessibilityRole="button"
          accessibilityLabel={row.spoken}
          accessibilityHint={HINT}
          onPress={() => onOpen(row.key)}
          style={[styles.row, i > 0 && styles.divided]}
        >
          <Text style={styles.label}>{row.label}</Text>
          {/* The figure never gives way and is never cut: the name wraps. */}
          <Text testID={`capital-row-value-${row.key}`} style={[styles.value, row.sand && styles.sand]}>
            {row.value}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: CAPITAL_LAYOUT.row, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: space.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge },
  label: { ...type.body, color: color.fg.default, flexShrink: 1 },
  value: { ...type.body, color: color.fg.default, fontVariant: ["tabular-nums"], flexShrink: 0 },
  sand: { color: color.limit.low },
});
