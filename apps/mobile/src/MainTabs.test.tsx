import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { tokens } from "@hale/tokens";
import { MainTabs } from "./MainTabs";
import { Pressable } from "react-native";
import { fakeApi, memoryStore, passTime, renderWith } from "./testing";
import { PrivacyProvider, usePrivacy } from "./privacy";

// The screens themselves are tested on their own; here only which one is shown and with what.
jest.mock("./screens/Today", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  return {
    Today: ({ onOpenActivity, onOpenPlan, onOpenInsights, ...rest }: { onOpenActivity: (day?: string) => void; onOpenPlan?: () => void; onOpenInsights?: () => void }) => (
      <>
        <Text>{`Сегодня получает ещё: ${Object.keys(rest).join(",")}`}</Text>
        <Pressable accessibilityRole="button" onPress={() => onOpenActivity("2026-11-20")}>
          <Text>экран Сегодня</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="неизвестный вопрос" onPress={() => onOpenActivity()} />
        <Pressable accessibilityRole="button" accessibilityLabel="ещё платежи" onPress={() => onOpenPlan?.()} />
        <Pressable accessibilityRole="button" accessibilityLabel="месяц" onPress={() => onOpenInsights?.()} />
      </>
    ),
  };
});
jest.mock("./screens/Activity", () => {
  const { Text } = jest.requireActual("react-native");
  return { Activity: ({ route }: { route?: { params?: { day?: string; category?: string; place?: string; placeName?: string; from?: string; to?: string; observation?: boolean; all?: boolean; at?: number } } }) => {
      const p = route?.params;
      // From the observation: its days and that it came from there, as «Операции» need them for the card (В7).
      const seen = p?.observation ? ` ${p.from}..${p.to} наблюдение ${typeof p.at}` : "";
      // One place of «Итоги»: its days, or all time (Я8, ЯВ23а).
      if (p?.place) return <Text>{`экран Операции место ${p.place} ${p.placeName} ${p.from && p.to ? `${p.from}..${p.to}` : "за всё время"} ${typeof p.at}`}</Text>;
      return <Text>{`экран Операции ${p?.day ?? p?.category ?? (p?.all ? `все ${typeof p.at}` : "")}${seen}`}</Text>;
    },
  };
});
jest.mock("./screens/Plan", () => {
  const { Text } = jest.requireActual("react-native");
  const { formatMoney } = jest.requireActual("./format");
  // An amount, to see that the screen draws again when «Скрыть суммы» changes (Н5).
  return { Plan: () => <><Text>экран План</Text><Text>{`план ${formatMoney(100_000)}`}</Text></> };
});
jest.mock("./screens/Insights", () => {
  const { Pressable, Text } = jest.requireActual("react-native");
  return {
    Insights: ({
      onOpenCategory,
      onOpenObservation,
      onOpenPlace,
      focused,
      runningAt,
    }: {
      onOpenCategory: (category: string, from: string, to: string) => void;
      onOpenObservation?: (category: string, from: string, to: string) => void;
      onOpenPlace?: (key: string, name: string, from?: string, to?: string) => void;
      focused?: boolean;
      runningAt?: number;
    }) => (
      <>
        <Pressable accessibilityRole="button" onPress={() => onOpenCategory("cafe", "2026-11-01", "2026-11-20")}>
          <Text>экран Итоги</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="наблюдение" onPress={() => onOpenObservation?.("groceries", "2026-11-14", "2026-11-20")} />
        <Pressable accessibilityRole="button" accessibilityLabel="место" onPress={() => onOpenPlace?.("b2", "АТБ", "2026-10-01", "2026-10-31")} />
        <Pressable accessibilityRole="button" accessibilityLabel="подписка" onPress={() => onOpenPlace?.("a1", "Netflix")} />
        <Text>{focused ? "Итоги на экране" : "Итоги не на экране"}</Text>
        <Text>{`Итоги: текущий месяц ${runningAt ?? "не просили"}`}</Text>
      </>
    ),
  };
});

const cash = () => fakeApi({ cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 250_000 })) });
const tab = (name: string) => screen.getByRole("tab", { name });

describe("MainTabs: the native tab bar", () => {
  it("has four named tabs — «Обзор», «Операции», «Впереди», «Итоги» — and «Добавить» apart, in the search place", async () => {
    await renderWith(<MainTabs />, cash());
    expect(screen.getAllByRole("tab").map((t) => t.props.accessibilityLabel)).toEqual(["Обзор", "Операции", "Впереди", "Итоги", "Добавить"]);
    // The names are drawn in the bar, under the icons.
    for (const name of ["Обзор", "Операции", "Впереди", "Итоги"]) expect(within(tab(name)).getByText(name)).toBeTruthy();
    for (const old of ["Сегодня", "План"]) expect(screen.queryByRole("tab", { name: old })).toBeNull();
    expect(tab("Обзор").props.accessibilityState.selected).toBe(true);
    // iOS 26 draws the search role as its own glass circle after the tabs.
    expect(screen.getByTestId("tab-role-Add").props.accessibilityHint).toBe("search");
  });

  it("draws an SF Symbol for each tab: the filled one for the current tab where the symbol has both", async () => {
    await renderWith(<MainTabs />, cash());
    const symbols = { Обзор: ["house", "house.fill"], Операции: ["list.bullet", "list.bullet"], Впереди: ["calendar", "calendar"], Итоги: ["chart.pie", "chart.pie.fill"] } as const;
    for (const current of Object.keys(symbols)) {
      await fireEvent.press(tab(current));
      await waitFor(() => expect(tab(current).props.accessibilityState.selected).toBe(true));
      for (const [name, [plain, filled]] of Object.entries(symbols)) {
        expect(within(tab(name)).getByTestId(`tab-symbol-${name === current ? filled : plain}`)).toBeTruthy();
      }
    }
    expect(within(tab("Добавить")).getByTestId("tab-symbol-plus")).toBeTruthy();
  });

  it("switches tabs at once: the page animation is off, so two screens never fade through each other", async () => {
    await renderWith(<MainTabs />, cash());
    // The bar reports the flag; on iOS 26 the patch of react-native-bottom-tabs makes it an instant transition.
    expect(screen.getByTestId("tab-bar").props.accessibilityValue).toEqual({ text: "no-page-animations" });
  });

  it("mounts every tab at launch, so a first visit does not show an empty screen while it mounts", async () => {
    await renderWith(<MainTabs />, cash());
    expect(screen.getByText("экран Сегодня")).toBeTruthy();
    for (const other of ["экран План", "экран Итоги", "экран Операции "]) {
      expect(screen.getByText(other, { includeHiddenElements: true })).toBeTruthy();
      expect(screen.queryByText(other)).toBeNull();
    }
  });

  it("tints the current tab white from the tokens, not the system blue", async () => {
    await renderWith(<MainTabs />, cash());
    expect(screen.getByTestId("tab-bar").props.accessibilityHint).toBe(tokens.color.fg.default);
  });

  it("switches tabs", async () => {
    await renderWith(<MainTabs />, cash());
    expect(screen.getByText("экран Сегодня")).toBeTruthy();
    await fireEvent.press(tab("Впереди"));
    expect(await screen.findByText("экран План")).toBeTruthy();
    expect(tab("Впереди").props.accessibilityState.selected).toBe(true);
    await fireEvent.press(tab("Итоги"));
    expect(await screen.findByText("экран Итоги")).toBeTruthy();
  });

  it("«Ещё N» under the payments of «Сегодня» opens the «План» tab (ЧЛ6)", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(screen.getByRole("button", { name: "ещё платежи" }));
    expect(await screen.findByText("экран План")).toBeTruthy();
    expect(tab("Впереди").props.accessibilityState.selected).toBe(true);
  });

  it("the month's header on «Сегодня» opens the «Итоги» tab (ЧЛ7)", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(screen.getByRole("button", { name: "месяц" }));
    expect(await screen.findByText("экран Итоги")).toBeTruthy();
    expect(tab("Итоги").props.accessibilityState.selected).toBe(true);
  });

  it("the month's header asks «Итоги» for the running month, as a new arrival each time; their own tab does not (Н4)", async () => {
    const asked = () => screen.getByText(/^Итоги: текущий месяц /, { includeHiddenElements: true }).props.children as string;
    const at = () => Number(asked().replace("Итоги: текущий месяц ", ""));
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(tab("Итоги"));
    expect(asked()).toBe("Итоги: текущий месяц не просили");
    await fireEvent.press(tab("Обзор"));
    await fireEvent.press(screen.getByRole("button", { name: "месяц" }));
    await waitFor(() => expect(at()).toBeGreaterThan(0));
    expect(tab("Итоги").props.accessibilityState.selected).toBe(true);
    const first = at();
    // The tab touched later is no new arrival.
    await fireEvent.press(tab("Обзор"));
    await passTime(5);
    await fireEvent.press(tab("Итоги"));
    expect(at()).toBe(first);
    await fireEvent.press(tab("Обзор"));
    await fireEvent.press(screen.getByRole("button", { name: "месяц" }));
    await waitFor(() => expect(at()).toBeGreaterThan(first));
  });

  it("«Добавить» opens the add sheet over the current tab and does not leave it (Д5)", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(tab("Впереди"));
    await fireEvent.press(tab("Добавить"));
    expect(await screen.findByRole("button", { name: "Трата" })).toBeTruthy();
    expect(tab("Впереди").props.accessibilityState.selected).toBe(true);
    expect(screen.getByText("экран План")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Трата" }));
    expect(await screen.findByLabelText("Сумма")).toBeTruthy();
  });

  it("a place of «Итоги» opens «Операции» over its month, a subscription for all time (ЯВ23а)", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(tab("Итоги"));
    await fireEvent.press(await screen.findByRole("button", { name: "место" }));
    expect(await screen.findByText("экран Операции место b2 АТБ 2026-10-01..2026-10-31 number")).toBeTruthy();
    expect(tab("Операции").props.accessibilityState.selected).toBe(true);
    // Nothing of the month is left for the subscription opened next.
    await fireEvent.press(tab("Итоги"));
    await fireEvent.press(await screen.findByRole("button", { name: "подписка" }));
    expect(await screen.findByText("экран Операции место a1 Netflix за всё время number")).toBeTruthy();
  });

  it("jumps to «Операции» with the day from «Сегодня» and the category from «Итоги»", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(screen.getByRole("button", { name: "экран Сегодня" }));
    expect(await screen.findByText("экран Операции 2026-11-20")).toBeTruthy();
    expect(tab("Операции").props.accessibilityState.selected).toBe(true);
    await fireEvent.press(tab("Итоги"));
    await fireEvent.press(await screen.findByRole("button", { name: "экран Итоги" }));
    await waitFor(() => expect(screen.getByText("экран Операции cafe")).toBeTruthy());
  });

  it("today's observation on «Итоги» opens «Операции» on its category and days, as from the observation (Н1д)", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(tab("Итоги"));
    await fireEvent.press(await screen.findByRole("button", { name: "наблюдение" }));
    expect(await screen.findByText("экран Операции groceries 2026-11-14..2026-11-20 наблюдение number")).toBeTruthy();
    expect(tab("Операции").props.accessibilityState.selected).toBe(true);
  });

  it("«Сегодня» is given no way to the observation any more (Н1д)", async () => {
    await renderWith(<MainTabs />, cash());
    expect(screen.getByText("Сегодня получает ещё: ")).toBeTruthy();
  });

  it("tells «Итоги» whether they are the tab on the screen: mounted at launch, they are not yet (Н1д)", async () => {
    await renderWith(<MainTabs />, cash());
    expect(screen.getByText("Итоги не на экране", { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(tab("Итоги"));
    expect(await screen.findByText("Итоги на экране")).toBeTruthy();
    await fireEvent.press(tab("Впереди"));
    await waitFor(() => expect(screen.getByText("Итоги не на экране", { includeHiddenElements: true })).toBeTruthy());
  });

  it("from a question the app cannot ask, opens «Операции» on everything, as a new arrival each time (ЯВ6)", async () => {
    await renderWith(<MainTabs />, cash());
    await fireEvent.press(screen.getByRole("button", { name: "неизвестный вопрос" }));
    expect(await screen.findByText("экран Операции все number")).toBeTruthy();
    expect(tab("Операции").props.accessibilityState.selected).toBe(true);
  });
});

describe("MainTabs and «Скрыть суммы» (Н5)", () => {
  function Hide() {
    const { setHidden } = usePrivacy();
    return <Pressable accessibilityRole="button" accessibilityLabel="скрыть" onPress={() => void setHidden(true)} />;
  }

  it("a tab's screen draws again when the switch changes, though the navigator keeps it as it was", async () => {
    await renderWith(
      <PrivacyProvider store={memoryStore()}>
        <Hide />
        <MainTabs />
      </PrivacyProvider>,
      cash(),
    );
    await fireEvent.press(await screen.findByRole("tab", { name: "Впереди" }));
    expect(await screen.findByText("план 1\u00A0000\u00A0₴")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "скрыть" }));
    expect(await screen.findByText("план •••\u00A0₴")).toBeTruthy();
  });
});
