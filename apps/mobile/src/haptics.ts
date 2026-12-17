import { Platform } from "react-native";
import * as Haptics from "expo-haptics";
import { MutationCache } from "@tanstack/react-query";

/**
 * A light touch of the phone (task Н6): the answer to a question, «Оплачено», a save, a deletion.
 *
 * It is the system's own light impact (`UIImpactFeedbackGenerator`), which iOS itself keeps silent when «Системная
 * тактильность» or «Вибрация» is off in the phone's settings, in Low Power Mode and while the camera or dictation is
 * on. iOS gives an app no way to read that setting, so the app does not ask: it never uses the vibration motor, which
 * would ignore it. Off the iPhone (the app is made for iOS) and on any failure it stays quiet.
 */
export function tap(): void {
  if (Platform.OS !== "ios") return;
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  } catch {
    // No haptics on this phone: nothing to say.
  }
}

/**
 * The mark of a change the person made by hand (`meta` of a mutation in `api/queries.ts`): once the server has taken
 * it, the phone answers with `tap`. Requests the app sends by itself carry no mark and stay quiet, and so does a
 * refused change.
 */
export const HAPTIC = { haptic: true } as const;

/** The mutation cache of the app's query client: one place that taps after every marked change the server took. */
export function hapticMutationCache(): MutationCache {
  return new MutationCache({
    onSuccess: (_data, _variables, _context, mutation) => {
      if (mutation.meta?.haptic === true) tap();
    },
  });
}
