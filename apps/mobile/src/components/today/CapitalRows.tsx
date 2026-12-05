import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { CapitalRow, CapitalRowKey } from "../../capital";
import { Icon } from "../Icon";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, space, type } = tokens;

/** A whole phrase, so it can be translated as it is. */
const HINT = "Открывает подробности";

/**
 * The rows under the chart of «Обзор» (task К3): a name with a quiet second line under it, a figure at the right,
 * a chevron, and a hairline over each row. Not a card: the rows stand on the screen itself.
 *
 * Contract: `capitalRows` decides which rows there are and what they say; with none nothing is drawn. Each row is a
 * button, read aloud as one thing, that calls `onOpen` with its key — the screen decides where that leads.
 * A shortage's figure is sand; nothing here is red.
 */
export function CapitalRows({ rows, onOpen }: { rows: readonly CapitalRow[]; onOpen: (key: CapitalRowKey) => void }) {
  if (rows.length === 0) return null;
  return (
    <View testID="capital-rows">
      {rows.map((row) => (
        <Pressable
          key={row.key}
          testID={`capital-row-${row.key}`}
          accessibilityRole="button"
          accessibilityLabel={row.spoken}
          accessibilityHint={HINT}
          onPress={() => onOpen(row.key)}
          style={styles.row}
        >
          <View style={styles.names}>
            <Text style={styles.label}>{row.label}</Text>
            {row.note !== null && (
              <Text testID={`capital-row-note-${row.key}`} style={styles.note}>
                {row.note}
              </Text>
            )}
          </View>
          {/* The figure never gives way and is never cut: the name wraps. */}
          <Text testID={`capital-row-value-${row.key}`} style={[styles.value, row.sand && styles.sand]}>
            {row.value}
          </Text>
          <View testID={`capital-row-chevron-${row.key}`}>
            <Icon name="chevron" color={color.list.chevron} size={16} />
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: CAPITAL_LAYOUT.row,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.card.edge,
  },
  names: { flex: 1 },
  label: { ...type.body, color: color.fg.default },
  note: { ...type.label, fontWeight: "400", color: color.fg.subtle },
  value: { ...type.body, fontWeight: "500", color: color.fg.default, fontVariant: ["tabular-nums"], flexShrink: 0 },
  sand: { color: color.limit.low },
});
