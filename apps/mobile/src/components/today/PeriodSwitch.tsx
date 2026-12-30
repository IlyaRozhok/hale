import { StyleSheet, View } from "react-native";
import { Segmented } from "../Segmented";
import { CAPITAL_LAYOUT } from "./capitalLayout";

/** The room one period's word takes: two of them are as wide as the switch of «Обзор» always was. */
const SEGMENT = 104;

/**
 * The period of the capital's chart (tasks К3, СБ5) in the app's own segmented control (`Segmented`, UIKit's control:
 * the system draws its material and the chosen segment). It stands at the left and is as wide as its words need, not
 * the whole row — until there are more of them than the row holds, and then it is the row's width.
 *
 * Contract: the screen holds the choice and gives its own list of periods — «Сегодня» its two (`PERIODS`), «Итоги»
 * those it has days for (`chartPeriods`). The control shows them in their order and calls `onChoose` with the key of
 * a tapped one.
 */
export function PeriodSwitch<K extends string>({ periods, chosen, onChoose }: { periods: readonly { key: K; title: string }[]; chosen: K; onChoose: (key: K) => void }) {
  const options = periods.map((p) => ({ key: p.key, label: p.title }));
  return (
    <View style={styles.row}>
      <Segmented testID="capital-periods" options={options} value={chosen} onChange={onChoose} style={[styles.control, { width: SEGMENT * options.length }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: CAPITAL_LAYOUT.periods, flexDirection: "row", alignItems: "center" },
  control: { maxWidth: "100%" },
});
