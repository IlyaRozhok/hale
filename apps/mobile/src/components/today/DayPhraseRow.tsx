import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import type { ObservationRef } from "@hale/contracts";
import { observationRef, type Phrase, type PhraseAction } from "../../dayPhrase";
import { Icon } from "../Icon";

const { color, space, touchMin, type } = tokens;

/**
 * The line under the sum (task Н1в): one pressable line, centred under the arc, with a quiet chevron at its end.
 * It is drawn only when there is a phrase: on an ordinary day the screen does not mount it, and nothing stands in
 * its place.
 *
 * Contract: the screen builds the phrase (`dayPhrase`) and decides what its action opens; the row shows the text and
 * hands the action back through `onAct`. VoiceOver is told the text. When the phrase says an observation (В7), the
 * row tells the server, once a day, that it was shown: `markShown` is the screen's `useMarkObservationShown()`, kept
 * there so its once-a-day memory does not depend on whether a phrase is on the screen.
 */
export function DayPhraseRow({
  phrase,
  date,
  onAct,
  markShown,
}: {
  phrase: Phrase;
  /** The Kyiv day the data is for, ISO. */
  date: string;
  onAct: (action: PhraseAction) => void;
  markShown: (date: string, ref: ObservationRef) => void;
}) {
  const noticed = phrase.action.kind === "observation" ? observationRef(phrase.action.observation) : null;
  return (
    <>
      <Pressable testID="day-phrase" accessibilityRole="button" accessibilityLabel={phrase.text} onPress={() => onAct(phrase.action)} style={styles.phraseRow}>
        <Text style={styles.phrase}>{phrase.text}</Text>
        <View testID="day-phrase-chevron">
          <Icon name="chevron" color={color.list.chevron} size={14} />
        </View>
      </Pressable>
      {noticed && <MarkShown date={date} which={noticed} mark={markShown} />}
    </>
  );
}

/** Tells the server, once a day, that the phrase showed this observation: from then on it is today's. */
function MarkShown({ date, which, mark }: { date: string; which: ObservationRef; mark: (date: string, ref: ObservationRef) => void }) {
  // `mark` is new on each render and keeps its own once-a-day memory: the observation is what the effect follows.
  useEffect(() => mark(date, which), [date, which.kind, which.category]);
  return null;
}

const styles = StyleSheet.create({
  phraseRow: { minHeight: touchMin, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs, paddingHorizontal: space.xs },
  // The text gives way to the chevron and wraps; a long phrase stands in two centred lines.
  phrase: { ...type.body, color: color.fg.default, textAlign: "center", flexShrink: 1 },
});
