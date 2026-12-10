import { Pressable, StyleSheet, Text } from "react-native";
import { tokens } from "@hale/tokens";

const { color, space, touchMin, type } = tokens;

/**
 * The one way a window closes (Я6): the quiet word «Закрыть» at the top right, in every sheet and in Settings alike,
 * with no «×» and no «Понятно» of their own. `disabled` while the window waits for the server's answer (ЯВ24).
 */
export function CloseButton({ onPress, disabled = false }: { onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Закрыть"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.close, disabled && styles.off]}
    >
      <Text style={styles.closeText}>Закрыть</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  close: { minHeight: touchMin, justifyContent: "center", paddingHorizontal: space.sm },
  // As a disabled main button (PrimaryButton).
  off: { opacity: 0.6 },
  closeText: { ...type.label, color: color.fg.muted },
});
