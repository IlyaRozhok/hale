import { Pressable, StyleSheet, Text, View } from "react-native";
import { tokens } from "@hale/tokens";
import { Icon } from "../Icon";

const { color, radius, space, touchMin, type } = tokens;

/** The product's name as it is written: lowercase. VoiceOver is told it as a name. */
const WORDMARK = "hale";
const WORDMARK_LABEL = "Hale";

/**
 * The wordmark at the left of a header: text, not a picture — heavy, in the strong text colour. It is a header for
 * VoiceOver. Exported so the other tabs can stand under the same mark when they get this header.
 */
export function Wordmark() {
  return (
    <Text testID="wordmark" accessibilityRole="header" accessibilityLabel={WORDMARK_LABEL} style={styles.wordmark} allowFontScaling={false}>
      {WORDMARK}
    </Text>
  );
}

/**
 * The header of «Обзор»: the wordmark at the left; the bell with the open questions and the settings button (a gear)
 * at the right. It shows no date (task Н1а: the phone shows it); the row stays as tall as its buttons.
 *
 * Contract: `questions` is the number of questions still waiting (answers hidden while their call runs are already
 * left out by the screen). With none the bell keeps its place but is not a button (task Я9). The header owns no state:
 * the screen opens the questions' list and the settings.
 */
export function TodayHeader({
  questions,
  onOpenQuestions,
  onOpenSettings,
}: {
  questions: number;
  onOpenQuestions: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <View style={styles.header}>
      <Wordmark />
      <View style={styles.headerButtons}>
        {/* Task Я9: with nothing to answer the bell keeps its place (the header does not jump) but is not a button. */}
        {questions > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Вопросы: ${questions}`} onPress={onOpenQuestions} style={styles.profile}>
            <Icon name="bell" color={color.fg.muted} size={20} />
            <View testID="questions-badge" style={styles.badge}>
              {/* The number already fills its round badge: like the system's own badges it keeps its size with a larger
                  system text (task Н6); VoiceOver reads it in the button's name. */}
              <Text style={styles.badgeText} allowFontScaling={false}>
                {questions}
              </Text>
            </View>
          </Pressable>
        ) : (
          <View accessible accessibilityLabel="Вопросов нет" style={styles.profile}>
            <Icon name="bell" color={color.fg.muted} size={20} />
          </View>
        )}
        <SettingsButton onPress={onOpenSettings} />
      </View>
    </View>
  );
}

/**
 * The header when the data did not load: only the settings button, so settings and «Выйти» stay reachable. The export
 * keeps its old «profile» name so the screen that uses it does not change.
 */
export function TodayHeaderProfileOnly({ onOpenSettings }: { onOpenSettings: () => void }) {
  return (
    <View style={styles.header}>
      <Wordmark />
      <SettingsButton onPress={onOpenSettings} />
    </View>
  );
}

/**
 * Task ЯМ7 (the owner's «Все А»): settings open from this button in the header, not from «План». Task ЯВ25 (the owner's
 * variant А): it draws a gear, not a person, so it does not promise a profile; its VoiceOver name stays «Настройки».
 */
function SettingsButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Настройки" onPress={onPress} style={styles.profile}>
      <Icon name="settings" color={color.fg.muted} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  wordmark: { fontSize: 28, lineHeight: 34, fontWeight: "800", letterSpacing: -1, color: color.fg.strong },
  headerButtons: { flexDirection: "row", alignItems: "center", gap: space.sm },
  profile: { minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center", borderRadius: radius.full, backgroundColor: color.glass.row },
  badge: {
    position: "absolute",
    top: space.xs,
    right: space.xs,
    minWidth: space.lg,
    height: space.lg,
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    backgroundColor: color.accent.signal,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { ...type.caption, fontWeight: "500", color: color.accent.fgOnSignal },
});
