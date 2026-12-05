import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { Phrase, PhraseAction } from "../../dayPhrase";
import { Icon } from "../Icon";

const { color, space, touchMin, type } = tokens;

/**
 * The line under the sum (task Н1в): one pressable line, centred under the arc, with a quiet chevron at its end.
 * It is drawn only when there is a phrase: on an ordinary day the screen does not mount it, and nothing stands in
 * its place.
 *
 * Contract: the screen builds the phrase (`dayPhrase`) and decides what its action opens; the row shows the text and
 * hands the action back through `onAct`. VoiceOver is told the text.
 */
export function DayPhraseRow({ phrase, onAct }: { phrase: Phrase; onAct: (action: PhraseAction) => void }) {
  return (
    <Pressable testID="day-phrase" accessibilityRole="button" accessibilityLabel={phrase.text} onPress={() => onAct(phrase.action)} style={styles.phraseRow}>
      <Text style={styles.phrase}>{phrase.text}</Text>
      <View testID="day-phrase-chevron">
        <Icon name="chevron" color={color.list.chevron} size={14} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  phraseRow: { minHeight: touchMin, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs, paddingHorizontal: space.xs },
  // The text gives way to the chevron and wraps; a long phrase stands in two centred lines.
  phrase: { ...type.body, color: color.fg.default, textAlign: "center", flexShrink: 1 },
});
