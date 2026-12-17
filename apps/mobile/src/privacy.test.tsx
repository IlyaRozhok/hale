import { AppState, Pressable, Text, type AppStateStatus } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as LocalAuthentication from "expo-local-authentication";
import type { KeyValueStore } from "./api/persist";
import { memoryStore as memory } from "./testing";
import { formatMoney } from "./format";
import { FACE_ID_KEY, FaceIdLock, HIDE_AMOUNTS_KEY, PrivacyProvider, useAmountsHidden, usePrivacy } from "./privacy";

const auth = LocalAuthentication.authenticateAsync as jest.Mock;
const enrolled = LocalAuthentication.isEnrolledAsync as jest.Mock;

/** Catches the AppState listener so a test can send the app to the background and back. */
function appState(): (s: AppStateStatus) => Promise<void> {
  const listeners: ((s: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_, l) => {
    listeners.push(l as (s: AppStateStatus) => void);
    return { remove: () => undefined } as never;
  });
  return async (s) => {
    await act(async () => {
      for (const l of listeners) l(s);
    });
  };
}

/** A screen as the app's screens are: it asks whether amounts are hidden, so it draws again when that changes. */
function App() {
  useAmountsHidden();
  return <Text>{`Свободно ${formatMoney(1_032_500)}`}</Text>;
}

function Switches() {
  const p = usePrivacy();
  return (
    <>
      <Text>{`faceId:${p.faceId} hidden:${p.hidden}`}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="face on" onPress={() => void p.setFaceId(true).then((a) => setAnswer(String(a)))} />
      <Pressable accessibilityRole="button" accessibilityLabel="face off" onPress={() => void p.setFaceId(false)} />
      <Pressable accessibilityRole="button" accessibilityLabel="hide on" onPress={() => void p.setHidden(true)} />
      <Pressable accessibilityRole="button" accessibilityLabel="hide off" onPress={() => void p.setHidden(false)} />
    </>
  );
}
let answer = "";
const setAnswer = (a: string) => {
  answer = a;
};

const locked = (store: KeyValueStore) => render(
  <PrivacyProvider store={store}>
    <FaceIdLock>
      <App />
    </FaceIdLock>
  </PrivacyProvider>,
);

afterEach(() => {
  jest.restoreAllMocks();
  auth.mockReset().mockResolvedValue({ success: true });
  enrolled.mockReset().mockResolvedValue(true);
  answer = "";
});

describe("«Скрыть суммы» (Н5)", () => {
  it("is off by default: amounts are written as they are", async () => {
    await render(<PrivacyProvider store={memory()}><App /></PrivacyProvider>);
    expect(await screen.findByText("Свободно 10\u00A0325\u00A0₴")).toBeTruthy();
  });

  it("when saved on, writes amounts as dots from the very first frame", async () => {
    await render(<PrivacyProvider store={memory({ [HIDE_AMOUNTS_KEY]: "1" })}><App /></PrivacyProvider>);
    expect(await screen.findByText("Свободно •••\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/10 325/)).toBeNull();
  });

  it("draws the app again when switched, and keeps the choice on this phone", async () => {
    const store = memory();
    await render(
      <PrivacyProvider store={store}>
        <Switches />
        <App />
      </PrivacyProvider>,
    );
    await fireEvent.press(await screen.findByLabelText("hide on"));
    expect(await screen.findByText("Свободно •••\u00A0₴")).toBeTruthy();
    expect(store.data.get(HIDE_AMOUNTS_KEY)).toBe("1");
    await fireEvent.press(screen.getByLabelText("hide off"));
    expect(await screen.findByText("Свободно 10\u00A0325\u00A0₴")).toBeTruthy();
    expect(store.data.has(HIDE_AMOUNTS_KEY)).toBe(false);
  });

  it("goes back when the choice cannot be saved", async () => {
    const store = memory();
    store.set = async () => {
      throw new Error("keychain");
    };
    const caught: unknown[] = [];
    function Hide() {
      const p = usePrivacy();
      return <Pressable accessibilityRole="button" accessibilityLabel="hide" onPress={() => void p.setHidden(true).catch((e) => caught.push(e))} />;
    }
    await render(<PrivacyProvider store={store}><Hide /><App /></PrivacyProvider>);
    await fireEvent.press(await screen.findByLabelText("hide"));
    await waitFor(() => expect(caught).toHaveLength(1));
    expect(screen.getByText("Свободно 10\u00A0325\u00A0₴")).toBeTruthy();
  });
});

describe("«Вход по Face ID» (Н5)", () => {
  it("is off by default: the app opens at once and Face ID is never asked", async () => {
    await locked(memory());
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
    expect(auth).not.toHaveBeenCalled();
  });

  it("when on, asks Face ID at the start and opens the app once it passed", async () => {
    let pass: (v: { success: true }) => void = () => undefined;
    auth.mockReturnValueOnce(new Promise((r) => (pass = r)));
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    await waitFor(() => expect(auth).toHaveBeenCalledTimes(1));
    expect(auth).toHaveBeenCalledWith(expect.objectContaining({ promptMessage: "Открыть Hale" }));
    // While Face ID looks, nothing of the app is drawn.
    expect(screen.queryByText(/Свободно/)).toBeNull();
    expect(screen.getByText("Hale")).toBeTruthy();
    await act(async () => pass({ success: true }));
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
  });

  it("after a cancel stays on a quiet screen with a button to try again, which opens the app", async () => {
    auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    const again = await screen.findByRole("button", { name: "Открыть по Face ID" });
    expect(screen.queryByText(/Свободно/)).toBeNull();
    await fireEvent.press(again);
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
    expect(auth).toHaveBeenCalledTimes(2);
  });

  it("after a face not recognised also stays locked with the button", async () => {
    auth.mockResolvedValueOnce({ success: false, error: "authentication_failed" });
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    expect(await screen.findByRole("button", { name: "Открыть по Face ID" })).toBeTruthy();
    expect(screen.queryByText(/Свободно/)).toBeNull();
  });

  it("opens the app as before when this iPhone has no Face ID set up: no dead end", async () => {
    enrolled.mockResolvedValue(false);
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
    expect(auth).not.toHaveBeenCalled();
  });

  it("opens the app as before when the person did not allow Hale to use Face ID", async () => {
    auth.mockResolvedValueOnce({ success: false, error: "not_available" });
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
  });

  it("opens the app when Face ID fails with an error of its own", async () => {
    auth.mockRejectedValueOnce(new Error("native"));
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
  });

  it("locks again after the background and asks on return, but not for the Face ID prompt's own inactive moment", async () => {
    const send = appState();
    await locked(memory({ [FACE_ID_KEY]: "1" }));
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
    expect(auth).toHaveBeenCalledTimes(1);

    // The prompt itself makes the app inactive and then active again: nothing happens.
    await send("inactive");
    await send("active");
    expect(auth).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Свободно/)).toBeTruthy();

    let pass: (v: { success: true }) => void = () => undefined;
    auth.mockReturnValueOnce(new Promise((r) => (pass = r)));
    await send("background");
    expect(screen.queryByText(/Свободно/)).toBeNull();
    await send("active");
    expect(auth).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Свободно/)).toBeNull();
    await act(async () => pass({ success: true }));
    expect(await screen.findByText(/Свободно/)).toBeTruthy();
  });

  it("does not lock after the background while the switch is off", async () => {
    const send = appState();
    await locked(memory());
    await send("background");
    await send("active");
    expect(screen.getByText(/Свободно/)).toBeTruthy();
    expect(auth).not.toHaveBeenCalled();
  });

  it("turns on only after Face ID passed, and saves it on this phone", async () => {
    const store = memory();
    await render(<PrivacyProvider store={store}><Switches /></PrivacyProvider>);
    await fireEvent.press(await screen.findByLabelText("face on"));
    expect(await screen.findByText("faceId:true hidden:false")).toBeTruthy();
    expect(auth).toHaveBeenCalledWith(expect.objectContaining({ promptMessage: "Включить вход по Face ID" }));
    expect(store.data.get(FACE_ID_KEY)).toBe("1");
    expect(answer).toBe("passed");
    await fireEvent.press(screen.getByLabelText("face off"));
    expect(await screen.findByText("faceId:false hidden:false")).toBeTruthy();
    expect(store.data.has(FACE_ID_KEY)).toBe(false);
  });

  it("stays off when Face ID was cancelled or is not there", async () => {
    const store = memory();
    await render(<PrivacyProvider store={store}><Switches /></PrivacyProvider>);
    auth.mockResolvedValueOnce({ success: false, error: "user_cancel" });
    await fireEvent.press(await screen.findByLabelText("face on"));
    await waitFor(() => expect(answer).toBe("refused"));
    enrolled.mockResolvedValueOnce(false);
    await fireEvent.press(screen.getByLabelText("face on"));
    await waitFor(() => expect(answer).toBe("unavailable"));
    expect(screen.getByText("faceId:false hidden:false")).toBeTruthy();
    expect(store.data.has(FACE_ID_KEY)).toBe(false);
  });
});
