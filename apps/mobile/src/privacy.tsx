import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { tokens } from "@hale/tokens";
import type { KeyValueStore } from "./api/persist";
import { setAmountsHidden } from "./format";

const { color, space, touchMin, type } = tokens;

/*
 * Task Н5: «Вход по Face ID» and «Скрыть суммы», two switches of this phone, both off until the person turns them on.
 * They are kept in the Keychain next to the token, not on the server: they belong to the device, not to the account,
 * and survive signing out.
 */
export const FACE_ID_KEY = "hale.face-id";
export const HIDE_AMOUNTS_KEY = "hale.hide-amounts";
const ON = "1";

/**
 * What Face ID answered. `passed`: it is the owner. `refused`: the person cancelled or was not recognised, so the
 * lock stays and offers to try again. `unavailable`: this iPhone cannot ask (no Face ID, none set up, no passcode,
 * the person did not allow Hale to use it, or the system failed), so nothing is locked: the app opens as it did
 * before Н5, with no dead end.
 */
export type FaceIdAnswer = "passed" | "refused" | "unavailable";

/** The answers after which the lock stays, with its button to try again; any other failure opens the app. */
const STAYS_LOCKED: ReadonlySet<string> = new Set(["user_cancel", "system_cancel", "app_cancel", "authentication_failed", "lockout", "timeout", "user_fallback"]);

/**
 * Asks Face ID once. The system falls back to the phone's passcode after failed tries (iOS's own rule), so a face
 * that is not recognised never leaves the person without a way in.
 */
export async function askFaceId(promptMessage: string): Promise<FaceIdAnswer> {
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return "unavailable";
    const result = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: "Отмена" });
    if (result.success) return "passed";
    return STAYS_LOCKED.has(result.error) ? "refused" : "unavailable";
  } catch {
    return "unavailable";
  }
}

type Privacy = {
  faceId: boolean;
  hidden: boolean;
  /** Turning on asks Face ID first and keeps the switch only when it passed; turning off just saves. Throws when it could not be saved. */
  setFaceId: (on: boolean) => Promise<FaceIdAnswer | null>;
  /** Throws when it could not be saved; the switch is then as it was. */
  setHidden: (on: boolean) => Promise<void>;
};

/** Outside a provider both are off and cannot be changed, so a screen renders on its own. */
const PrivacyContext = createContext<Privacy>({
  faceId: false,
  hidden: false,
  setFaceId: async () => null,
  setHidden: async () => undefined,
});

/** Both switches and their setters. */
export const usePrivacy = (): Privacy => useContext(PrivacyContext);

/**
 * Whether amounts are hidden. A screen that calls it draws again when the switch changes: the formatters then write
 * every amount anew. A screen below the tab navigator must call it, since the navigator does not draw a screen again
 * by itself (MainTabs).
 */
export const useAmountsHidden = (): boolean => useContext(PrivacyContext).hidden;

const save = (store: KeyValueStore, key: string, on: boolean) => (on ? store.set(key, ON) : store.remove(key));

/**
 * Reads both switches before anything is drawn, so neither an amount nor a locked screen shows for a moment before
 * the setting is known. A Keychain that cannot be read leaves both off.
 */
export function PrivacyProvider({ store, children }: { store: KeyValueStore; children: ReactNode }) {
  const [state, setState] = useState<{ faceId: boolean; hidden: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    const read = (key: string) => store.get(key).then((v) => v === ON, () => false);
    void Promise.all([read(FACE_ID_KEY), read(HIDE_AMOUNTS_KEY)]).then(([faceId, hidden]) => {
      if (!live) return;
      setAmountsHidden(hidden);
      setState({ faceId, hidden });
    });
    return () => {
      live = false;
    };
  }, [store]);

  const setHidden = useCallback(
    async (on: boolean) => {
      setAmountsHidden(on);
      setState((s) => s && { ...s, hidden: on });
      try {
        await save(store, HIDE_AMOUNTS_KEY, on);
      } catch (e) {
        setAmountsHidden(!on);
        setState((s) => s && { ...s, hidden: !on });
        throw e;
      }
    },
    [store],
  );

  const setFaceId = useCallback(
    async (on: boolean) => {
      const answer = on ? await askFaceId("Включить вход по Face ID") : null;
      if (on && answer !== "passed") return answer;
      await save(store, FACE_ID_KEY, on);
      setState((s) => s && { ...s, faceId: on });
      return answer;
    },
    [store],
  );

  if (state === null) return null;
  return <PrivacyContext.Provider value={{ ...state, setFaceId, setHidden }}>{children}</PrivacyContext.Provider>;
}

/**
 * The lock of «Вход по Face ID» over the signed-in app. With the switch on it asks Face ID when the app starts and
 * when it comes back from the background — not on `inactive`, which the Face ID prompt itself causes, so the prompt
 * never asks again for itself. While locked the app is not drawn at all (its sheets are system modals a view could not
 * cover), so after the lock the app opens anew on its first tab, with the data it had.
 *
 * A cancel or a face not recognised leaves a quiet screen with one button, «Открыть по Face ID», to ask again. When
 * this iPhone cannot ask, the app opens as if the switch were off.
 */
export function FaceIdLock({ children }: { children: ReactNode }) {
  const { faceId } = usePrivacy();
  const [locked, setLocked] = useState(faceId);
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(false);
  const faceIdRef = useRef(faceId);
  faceIdRef.current = faceId;

  const unlock = useCallback(async () => {
    if (askingRef.current) return;
    askingRef.current = true;
    setAsking(true);
    const answer = await askFaceId("Открыть Hale");
    askingRef.current = false;
    setAsking(false);
    if (answer !== "refused") setLocked(false);
  }, []);

  // At the start: ask at once when the switch is on.
  useEffect(() => {
    if (faceIdRef.current) void unlock();
  }, [unlock]);

  useEffect(() => {
    let away = false;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "background") {
        away = true;
        if (faceIdRef.current) setLocked(true);
      } else if (s === "active" && away) {
        away = false;
        if (faceIdRef.current) void unlock();
      }
    });
    return () => sub.remove();
  }, [unlock]);

  if (!locked) return <>{children}</>;
  return (
    <View style={styles.lock}>
      <Text style={styles.title}>Hale</Text>
      {!asking && (
        <Pressable accessibilityRole="button" accessibilityLabel="Открыть по Face ID" onPress={() => void unlock()} style={styles.button}>
          <Text style={styles.buttonText}>Открыть по Face ID</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lock: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.xl, paddingHorizontal: space.xl },
  title: { ...type.title, color: color.fg.default },
  button: { minHeight: touchMin, minWidth: touchMin, justifyContent: "center", paddingHorizontal: space.lg },
  buttonText: { ...type.label, color: color.fg.default },
});
