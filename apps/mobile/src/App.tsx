import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, focusManager } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { tokens } from "@hale/tokens";
import { API_URL } from "./config";
import { createApi } from "./api/client";
import { ApiProvider } from "./api/context";
import { createStorePersister, shouldPersist } from "./api/persist";
import { CACHE_KEY, TOKEN_KEY, keychain } from "./api/secureStore";
import { Login } from "./screens/Login";
import { MainTabs } from "./MainTabs";
import { Background } from "./components/Background";
import { createPushDeps } from "./pushNative";
import { registerPush } from "./push";
import { useApi } from "./api/context";
import { SessionProvider } from "./session";
import { FaceIdLock, PrivacyProvider } from "./privacy";
import { hapticMutationCache } from "./haptics";

const { color } = tokens;
const DAY = 24 * 60 * 60 * 1000;
const DEVICE_NAME = "iPhone";

function Main() {
  const api = useApi();
  // Ask for notifications once after login. A refusal or a missing token changes nothing.
  useEffect(() => {
    void registerPush(createPushDeps(api, keychain));
  }, [api]);

  // «Вход по Face ID» (Н5) locks the signed-in app; registering for notifications above does not wait for it.
  return (
    <FaceIdLock>
      <MainTabs />
    </FaceIdLock>
  );
}

export default function App() {
  // undefined: still reading the Keychain; null: signed out.
  const [token, setToken] = useState<string | null | undefined>(undefined);

  const client = useMemo(
    // A change the person made answers with a light tap once the server has taken it (Н6).
    () => new QueryClient({ mutationCache: hapticMutationCache(), defaultOptions: { queries: { gcTime: 7 * DAY, retry: 1 } } }),
    [],
  );
  const persister = useMemo(() => createStorePersister(keychain, CACHE_KEY), []);

  const signOut = useCallback(async () => {
    setToken(null);
    client.clear();
    await Promise.allSettled([keychain.remove(TOKEN_KEY), persister.removeClient()]);
  }, [client, persister]);

  const api = useMemo(
    () => createApi({ baseUrl: API_URL, getToken: () => keychain.get(TOKEN_KEY), onUnauthorized: () => void signOut() }),
    [signOut],
  );

  useEffect(() => {
    keychain.get(TOKEN_KEY).then(
      (t) => setToken(t),
      () => setToken(null),
    );
  }, []);

  // Refresh when the app comes back to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => focusManager.setFocused(s === "active"));
    return () => sub.remove();
  }, []);

  const leave = useCallback(() => void signOut(), [signOut]);

  const signedIn = async (t: string) => {
    await keychain.set(TOKEN_KEY, t);
    setToken(t);
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <View style={styles.backdrop}>
        <Background />
      </View>
      <PersistQueryClientProvider
        client={client}
        persistOptions={{ persister, maxAge: 7 * DAY, dehydrateOptions: { shouldDehydrateQuery: shouldPersist } }}
      >
        <ApiProvider api={api}>
          {/* «Вход по Face ID» and «Скрыть суммы» (Н5): read from the Keychain before anything is drawn. */}
          <PrivacyProvider store={keychain}>
            {token === undefined ? <View style={styles.blank} /> : token === null ? <Login deviceName={DEVICE_NAME} onSignedIn={signedIn} /> : (
              <SessionProvider signOut={leave}>
                <Main />
              </SessionProvider>
            )}
          </PrivacyProvider>
        </ApiProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  blank: { flex: 1 },
  backdrop: { ...(StyleSheet.absoluteFill as object), backgroundColor: color.surface.base },
});
