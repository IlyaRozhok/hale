import { StyleSheet, View } from "react-native";
import { PERIODS, type PeriodKey } from "../../capital";
import { Segmented } from "../Segmented";
import { CAPITAL_LAYOUT } from "./capitalLayout";

const OPTIONS = PERIODS.map((p) => ({ key: p.key, label: p.title }));

/**
 * The period of the chart of «Обзор» (task К3): «Неделя» / «Месяц» in the app's own segmented control (`Segmented`,
 * UIKit's control: the system draws its material and the chosen segment). It stands at the left and is as wide as two
 * short words need, not the whole row.
 *
 * Contract: the screen holds the choice; the control shows `PERIODS` in their order and calls `onChoose` with the key
 * of a tapped one.
 */
export function PeriodSwitch({ chosen, onChoose }: { chosen: PeriodKey; onChoose: (key: PeriodKey) => void }) {
  return (
    <View style={styles.row}>
      <Segmented testID="capital-periods" options={OPTIONS} value={chosen} onChange={onChoose} style={styles.control} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: CAPITAL_LAYOUT.periods, flexDirection: "row", alignItems: "center" },
  control: { width: 208 },
});
