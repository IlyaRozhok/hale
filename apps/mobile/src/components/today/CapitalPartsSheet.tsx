import { StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { CapitalDayDto } from "@hale/contracts";
import { PARTS_ON, PARTS_TITLE, capitalParts } from "../../capital";
import { shortDate } from "../../format";
import { Sheet } from "../Sheet";

const { color, space, touchMin, type } = tokens;

/**
 * «Из чего состоит» (task К3): the parts of the day's capital, then the total.
 *
 * Contract: `capitalParts` decides the rows — the server's parts that are not zero, the loans with a minus — and the
 * total is the server's own; nothing is added up here. The used credit is already inside «Карты»: it stands under
 * that row as a quiet line for reference and is never taken off again. The last row is the total, named as what is
 * left after the debts. Each row is read aloud as one thing. With `dated` (the figure is an earlier day's, not the
 * day the screen shows) the day stands under the title: «на 2 ноя».
 */
export function CapitalPartsSheet({ day, dated = false, onClose }: { day: CapitalDayDto; dated?: boolean; onClose: () => void }) {
  const parts = capitalParts(day);
  return (
    <Sheet title={PARTS_TITLE} subtitle={dated ? PARTS_ON.replace("{date}", shortDate(day.date)) : undefined} onClose={onClose}>
      <View testID="capital-parts">
        {parts.rows.map((row, i) => {
          const credit = row.key === "cards" ? parts.credit : null;
          return (
            <View
              key={row.key}
              testID={`capital-part-${row.key}`}
              accessible
              accessibilityLabel={credit ? `${row.label}: ${row.value}, ${credit}` : `${row.label}: ${row.value}`}
              style={[styles.row, i > 0 && styles.divided]}
            >
              <View style={styles.names}>
                <Text style={styles.label}>{row.label}</Text>
                {credit && <Text style={styles.note}>{credit}</Text>}
              </View>
              <Text style={styles.value}>{row.value}</Text>
            </View>
          );
        })}
        <View testID="capital-part-total" accessible accessibilityLabel={`${parts.total.label}: ${parts.total.value}`} style={[styles.row, parts.rows.length > 0 && styles.divided]}>
          <Text style={styles.totalLabel}>{parts.total.label}</Text>
          <Text style={styles.totalValue}>{parts.total.value}</Text>
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touchMin, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: space.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge },
  names: { flexShrink: 1 },
  label: { ...type.body, color: color.fg.default },
  note: { ...type.caption, color: color.fg.subtle, fontVariant: ["tabular-nums"] },
  value: { ...type.body, color: color.fg.default, fontVariant: ["tabular-nums"], flexShrink: 0 },
  totalLabel: { ...type.body, fontWeight: "600", color: color.fg.strong },
  totalValue: { ...type.body, fontWeight: "600", color: color.fg.strong, fontVariant: ["tabular-nums"], flexShrink: 0 },
});
