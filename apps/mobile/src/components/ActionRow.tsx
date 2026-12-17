import { Pressable, StyleSheet, Text } from "react-native";
import { tokens } from "@hale/tokens";
import { Glass } from "./Glass";

const { color, space, touchMin, type } = tokens;

/**
 * One quiet line that opens what it talks about; on glass, so the backdrop never runs under its text. `disabled`
 * (Н6): it takes no press, dims as «PrimaryButton» does, and VoiceOver says it is unavailable.
 */
export function ActionRow({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.press, disabled && styles.disabled]}
    >
      <Glass style={styles.row}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.arrow}>›</Text>
      </Glass>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  press: { minHeight: touchMin },
  disabled: { opacity: 0.6 },
  row: {
    minHeight: touchMin,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingVertical: 0,
  },
  label: { ...type.label, color: color.fg.default, flexShrink: 1 },
  arrow: { ...type.title, color: color.fg.subtle },
});
