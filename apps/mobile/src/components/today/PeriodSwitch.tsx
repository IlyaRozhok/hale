import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import { PERIODS, type PeriodKey } from "../../capital";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const { color, space, type } = tokens;

/**
 * The period of the capital chart (task К3): four plain words under the chart, one of them chosen — in the strong
 * text colour with a thin line under it; the others are muted. No fill and no border.
 *
 * Contract: the screen holds the choice; the row shows `PERIODS` in their order and calls `onChoose` with the key of
 * a pressed one. Each word has the role of a tab and says whether it is chosen; the row's role is `tabbar` and it is
 * `collapsable={false}`, for the reasons written in `TodayTabs.tsx`. A word keeps its weight when chosen, so the
 * others do not move.
 */
export function PeriodSwitch({ chosen, onChoose }: { chosen: PeriodKey; onChoose: (key: PeriodKey) => void }) {
  return (
    <View testID="capital-periods" accessibilityRole="tabbar" collapsable={false} style={styles.row}>
      {PERIODS.map((p) => {
        const selected = p.key === chosen;
        return (
          <Pressable
            key={p.key}
            testID={`capital-period-${p.key}`}
            accessibilityRole="tab"
            accessibilityLabel={p.title}
            accessibilityState={{ selected }}
            onPress={() => onChoose(p.key)}
            hitSlop={SLOP}
            style={styles.tab}
          >
            <View style={styles.word}>
              <Text style={[styles.title, selected && styles.chosen]}>{p.title}</Text>
              <View style={[styles.line, selected && styles.lineChosen]} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The words stand this far apart; each one's touch reaches half of it to either side. */
const WORD_GAP = space.xl;
const SLOP = { left: WORD_GAP / 2, right: WORD_GAP / 2 };

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: WORD_GAP },
  tab: { minHeight: CAPITAL_LAYOUT.periods, justifyContent: "center" },
  // As wide as the word, so the line under it is too.
  word: { gap: 6 },
  title: { ...type.label, color: color.fg.muted },
  chosen: { color: color.fg.strong },
  line: { height: 1.5, backgroundColor: "transparent" },
  lineChosen: { backgroundColor: color.fg.strong },
});
