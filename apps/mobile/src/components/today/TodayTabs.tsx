import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";

const { color, space, touchMin, type } = tokens;

/** The distance from one section of «Сегодня» to the next (`SECTION_GAP` in `LimitCard.tsx`); the screen already puts `space.md` between its rows. */
const SECTION_GAP = 26;

/**
 * The tab row of «Сегодня» (task Н1б): plain words, one of them chosen. Not the framed native control: no fill, no
 * border — the chosen word is in the strong text colour with a thin line under it, the others are muted.
 *
 * Contract:
 * - The screen decides which tabs exist and which is chosen; the row only shows them, in the order given, and calls
 *   `onChoose` with the key of a pressed one (the chosen one too).
 * - With one tab the row is still drawn, so the screen keeps its shape; with none nothing is drawn.
 * - Each tab is at least `touchMin` tall, has the role of a tab and says whether it is chosen. The row's role is
 *   `tabbar`: in React Native 0.88 it is the only tab role iOS gets a trait for (`fromString` for
 *   `AccessibilityTraits` in `ReactCommon/react/renderer/components/view/accessibilityPropsConversions.h` gives
 *   `tab` and `tablist` none).
 * - The row is `collapsable={false}` (task Н1г). Known from the React Native source: a plain `View` with a `testID`
 *   and a role forms a native view but not a stacking context (`ViewShadowNode.cpp`), so its children are mounted
 *   beside it, not inside it (`sliceChildShadowNodeViewPairs.cpp`), and the view with the tab-bar trait would be an
 *   empty leaf; `collapsable={false}` makes it the tabs' real container. Not known: what VoiceOver says. The aim is
 *   "tab" and which of how many; nobody has heard it on a device, with the prop or without.
 * - A tab is as wide as its word, and takes a touch half the gap further on each side: a short month («Май») is
 *   still a full target, and neighbours' areas meet without overlapping.
 * - A word keeps its weight when chosen, so the others do not move. At a large text size the words wrap to a
 *   second line.
 */
export function TodayTabs<K extends string>({ tabs, chosen, onChoose }: { tabs: readonly { key: K; title: string }[]; chosen: K; onChoose: (key: K) => void }) {
  if (tabs.length === 0) return null;
  return (
    <View testID="today-tabs" accessibilityRole="tabbar" collapsable={false} style={styles.row}>
      {tabs.map((tab) => {
        const selected = tab.key === chosen;
        return (
          <Pressable
            key={tab.key}
            testID={`today-tab-${tab.key}`}
            accessibilityRole="tab"
            accessibilityLabel={tab.title}
            accessibilityState={{ selected }}
            onPress={() => onChoose(tab.key)}
            hitSlop={SLOP}
            style={styles.tab}
          >
            <View style={styles.word}>
              <Text style={[styles.title, selected && styles.chosen]}>{tab.title}</Text>
              <View testID={`today-tab-line-${tab.key}`} style={[styles.line, selected && styles.lineChosen]} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The words stand this far apart; each tab's touch reaches half of it to either side. */
const WORD_GAP = space.xl;
const SLOP = { left: WORD_GAP / 2, right: WORD_GAP / 2 };

const styles = StyleSheet.create({
  // With the screen's own gap, `SECTION_GAP` stands above the row.
  row: { marginTop: SECTION_GAP - space.md, flexDirection: "row", flexWrap: "wrap", columnGap: WORD_GAP },
  tab: { minHeight: touchMin, justifyContent: "center" },
  // As wide as the word, so the line under it is too.
  word: { gap: 6 },
  title: { ...type.label, fontSize: 15, color: color.fg.muted },
  chosen: { color: color.fg.strong },
  line: { height: 1.5, backgroundColor: "transparent" },
  lineChosen: { backgroundColor: color.fg.strong },
});
