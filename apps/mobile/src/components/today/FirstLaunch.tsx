import { StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import { LimitArc } from "../../metal";
import { ARC, ARC_HEIGHT, ARC_WIDTH } from "../../metal/arc";
import { LAYOUT } from "../layout";
import { PrimaryButton } from "../PrimaryButton";

const { color, radius, space, type } = tokens;

/** Whole phrases, so they can be translated as they are (the owner's option А of 2 December 2026). */
const HEADING = "Сегодня можно";
const TITLE = "Сумма на день появится, когда вы добавите доход";
/** True for every way the form «Новый доход» takes an income: once a month, twice, or with no schedule. */
const NOTE = "Название, примерная сумма и когда он обычно приходит. Изменить можно в любой момент.";
const ADD = "Добавить доход";

/**
 * «Сегодня» before the first income (task ЯВ20, the owner's option А, drawn in the new look of Н1): the limit's arc
 * stands empty with «Сегодня можно» and a quiet dash in place of a figure, and under it one phrase, a short note and
 * one button. There is no figure: nothing to count it from yet.
 *
 * Contract: draws only this; the screen leaves out everything else (the sync line, the chart, the tabs, the capital,
 * the line of the day, the notes). The arc is the track alone, with no spark and no motion, and is hidden from
 * VoiceOver: the phrase says what it means. `onAddIncome` opens the form «Новый доход».
 */
export function FirstLaunch({ onAddIncome }: { onAddIncome: () => void }) {
  return (
    <View testID="first-launch" style={styles.section}>
      <View style={styles.dial} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.arc} pointerEvents="none">
          <LimitArc level={0} state={null} />
        </View>
        <View style={styles.inside}>
          <Text style={styles.eyebrow}>{HEADING}</Text>
          <View style={styles.dash} />
        </View>
      </View>
      <View style={styles.words}>
        <Text accessibilityRole="header" style={styles.title}>
          {TITLE}
        </Text>
        <Text style={styles.note}>{NOTE}</Text>
      </View>
      <View style={styles.button}>
        <PrimaryButton label={ADD} onPress={onAddIncome} />
      </View>
    </View>
  );
}

/** As in `LimitCard`: the heading starts this far under the arc's top. */
const ARC_TO_HEADING = 42;
/** The dash stands where the figure would, a little above the ring's centre. */
const DASH_TOP = 28;
const DASH_WIDTH = 40;
const DASH_HEIGHT = 4;
/** The phrase rises into the open bottom of the arc, as on the mockup. */
const UNDER_ARC = -space.xl;

const styles = StyleSheet.create({
  section: { marginTop: space.md, alignItems: "center" },
  dial: { width: ARC_WIDTH, height: ARC_HEIGHT, alignItems: "center" },
  arc: { position: "absolute", top: 0, left: 0 },
  inside: { paddingTop: ARC.pad + ARC_TO_HEADING, alignItems: "center" },
  eyebrow: { ...type.body, color: color.fg.muted, minHeight: LAYOUT.eyebrow + 4, textAlign: "center" },
  dash: { marginTop: DASH_TOP, width: DASH_WIDTH, height: DASH_HEIGHT, borderRadius: radius.full, backgroundColor: color.data.track },
  words: { marginTop: UNDER_ARC, gap: space.sm, alignItems: "center" },
  title: { ...type.title, color: color.fg.default, textAlign: "center" },
  note: { ...type.body, color: color.fg.muted, textAlign: "center" },
  button: { alignSelf: "stretch", marginTop: space.lg },
});
