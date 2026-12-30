import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { Alert, StyleSheet } from "react-native";
import * as Haptics from "expo-haptics";
import { tokens } from "@hale/tokens";
import type { BridgeStateDto, DailyStateDto } from "@hale/contracts";
import { Today } from "./Today";
import { allowMotion, passTime, watchMotion, calendarFixture, capitalDayFixture,fakeApi, insightsFixture, loanFixture, loanHistoryFixture, makeClient, renderWith, todayFixture } from "../testing";
import { ApiError, NetworkError } from "../api/client";

jest.mock("../metal", () => {
  const { View } = require("react-native");
  return {
    LimitArc: ({ level, state, entrance = 0 }: { level: number; state: string | null; entrance?: number }) => (
      <View testID="limit-visual" accessibilityHint={`arc:${state ?? "none"}:${level}`} accessibilityValue={{ text: `entrance:${entrance}` }} />
    ),
  };
});
jest.mock("@react-native-community/slider", () => {
  const React = require("react");
  return { __esModule: true, default: (props: object) => React.createElement("Slider", props) };
});

const noop = () => undefined;
const pressAlert = (alert: jest.SpyInstance, label: string) => {
  const buttons = alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
  buttons.find((b) => b.text === label)!.onPress!();
};
const bridgeState = (bridge: Partial<BridgeStateDto> = {}): DailyStateDto => ({
  mode: "bridge",
  daysLeft: 18,
  free: -1197000,
  dailyLimit: 45000,
  leftToday: 45000,
  level: 1,
  needsIncomeDate: false,
  bridge: { creditNeeded: 2007000, recommendedDaily: 45000, maxDailyWithinCredit: 56000, shortfall: 0, overPlan: false, confirmed: false, ...bridge },
});
const openQuestions = async () => fireEvent.press(await screen.findByRole("button", { name: /^Вопросы: / }));
/** The open «Вопросы» list. The same questions also stand on the screen as cards of «Для вас» (СБ6). */
const list = () => within(screen.getAllByTestId("sheet-panel")[0]!);
const openBridge = async () => fireEvent.press(await screen.findByText(/план до дохода/i));
/** Chooses a tab under the sum (Н1б): «До дохода», «Платежи» or the month's name. */
const openTab = async (name: string) => fireEvent.press(await screen.findByRole("tab", { name }));
const tabNames = () => screen.getAllByRole("tab").map((t) => t.props.accessibilityLabel as string);
/** Everything drawn, in its order on the screen: each node's testID and each text, to compare the places of the two. */
const drawnOrder = (): string[] => {
  const walk = (node: unknown): string[] => {
    if (typeof node === "string") return [node];
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node || typeof node !== "object") return [];
    const { props, children } = node as { props?: { testID?: string }; children?: unknown[] | null };
    return [...(props?.testID ? [props.testID] : []), ...(children ?? []).flatMap(walk)];
  };
  return walk(screen.toJSON());
};
const openCalendar = async () => fireEvent.press(await screen.findByRole("button", { name: /^Сегодня можно/ }));
const HIDDEN = { includeHiddenElements: true };
const levelOf = () => screen.getByTestId("limit-visual", HIDDEN).props.accessibilityHint as string;

describe("Today, normal mode", () => {
  it("shows the limit in its arc and the reserve to the income; no date, no line under the amount, no lists, no dollars", async () => {
    const state = { ...todayFixture().state, daysLeft: 17 };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
    expect(await screen.findByText("Сегодня можно")).toBeTruthy();
    // Н1а: the header shows no date, and on an ordinary day nothing is written under the amount.
    expect(screen.queryByText(/Понедельник|2 ноября/)).toBeNull();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/потрачено/i)).toBeNull();
    expect(screen.queryByText("Как посчитано")).toBeNull();
    // Н1б: three tabs under the sum, «До дохода» open: one figure with its caption, then the chart.
    expect(await screen.findByRole("tab", { name: "Ноябрь" })).toBeTruthy();
    expect(tabNames()).toEqual(["До дохода", "Платежи", "Ноябрь"]);
    expect(screen.getByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
    expect(screen.getByText("13\u00A0280\u00A0₴")).toBeTruthy();
    expect(screen.getByText("останется к доходу, 7 ноя")).toBeTruthy();
    // The count of days is not written: VoiceOver is told it with the figure.
    expect(screen.queryByText("17 дней")).toBeNull();
    expect(screen.getByLabelText("До дохода 17 дней. К доходу 7 ноя останется 13\u00A0280\u00A0₴.")).toBeTruthy();
    expect(screen.queryByText(/если держаться|запас/i)).toBeNull();
    expect(screen.queryByText("7 ноя · доход")).toBeNull();
    expect(screen.getByTestId("runway-chart")).toBeTruthy();
    expect(screen.queryByText(/до зарплаты/)).toBeNull();
    expect(screen.queryByText(/сейчас$/)).toBeNull();
    // The whole list of payments and the goals live in Plan: Today is the limit, one phrase and the open tab.
    // The nearest payments (ЧЛ6) and the month are one touch away, behind their tabs.
    expect(screen.queryByText("Скоро платить")).toBeNull();
    expect(screen.queryByText("Ближайший платёж")).toBeNull();
    expect(screen.queryByText("Квартплата")).toBeNull();
    expect(screen.queryByText("17\u00A0000\u00A0₴")).toBeNull();
    expect(screen.queryByText("18\u00A0220\u00A0₴")).toBeNull();
    expect(screen.queryByRole("button", { name: "Добавить операцию" })).toBeNull();
    expect(levelOf()).toBe("arc:ok:0.72");
    await openTab("Платежи");
    expect(screen.getByRole("tab", { name: "Платежи", selected: true })).toBeTruthy();
    expect(screen.queryByTestId("until-income")).toBeNull();
    const payments = within(screen.getByTestId("payments-section"));
    expect(within(payments.getByTestId("panel-figure")).getByText("17\u00A0000\u00A0₴")).toBeTruthy();
    expect(payments.getByText("до дохода")).toBeTruthy();
    expect(payments.getByText("6 ноя")).toBeTruthy();
    expect(payments.getByText("Квартплата")).toBeTruthy();
    expect(payments.getAllByText("17\u00A0000\u00A0₴")).toHaveLength(2);
    // «через 4 дня» and the count of payments are not written.
    expect(screen.queryByText(/через|\d до дохода/)).toBeNull();
  });

  it("an older server sends no runway: the screen is the limit alone", async () => {
    const old = todayFixture();
    delete old.runway;
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old) }));
    await screen.findByText("Сегодня можно");
    expect(screen.queryByText(/^(Запас|Останется|Не хватит)/)).toBeNull();
    expect(screen.queryByText("До дохода")).toBeNull();
    expect(screen.queryByText(/останется|к доходу/)).toBeNull();
    // Nor the payments (ЧЛ6): they are the runway's.
    expect(screen.queryByText("Платежи")).toBeNull();
    expect(screen.queryByText("Квартплата")).toBeNull();
    // Н1б: the only tab left is the month's, and its row is still drawn.
    expect(await screen.findByRole("tab", { name: "Ноябрь", selected: true })).toBeTruthy();
    expect(tabNames()).toEqual(["Ноябрь"]);
  });

  it("reads the same while no income date is known", async () => {
    const state = { ...todayFixture().state, needsIncomeDate: true };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
    expect(await screen.findByRole("button", { name: "Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день" })).toBeTruthy();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    expect(levelOf()).toBe("arc:ok:0.72");
  });

  it("keeps accounts off the home screen", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(screen.queryByText("Свои")).toBeNull();
    expect(screen.queryByText("Кредитные")).toBeNull();
  });

  it("keeps goals off Today: they are in Plan", async () => {
    const goals = [{ id: 1, name: "Подушка", saved: 50000, target: 500000 }];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ goals })) }));
    await screen.findByText("Сегодня можно");
    expect(screen.queryByText("Подушка")).toBeNull();
    expect(screen.queryByText("Цели")).toBeNull();
  });

  describe("the phrase of the day", () => {
    const yesterdayWithin = (month: string) =>
      calendarFixture({ month, today: "2026-11-02", days: month === "2026-11" ? [{ date: "2026-11-01", limit: 96_000, spent: 62_000, status: "within" as const }] : [] });

    it("an ordinary day: nothing under the sum, whatever yesterday was, and yesterday is not asked for (Н1в)", async () => {
      const calendar = jest.fn(async (month: string) => yesterdayWithin(month));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ calendar }));
      await screen.findByRole("tab", { name: "Ноябрь" });
      await act(async () => undefined);
      expect(screen.queryByTestId("day-phrase")).toBeNull();
      expect(screen.queryByText(/Вчера|позавчера|в лимите|Лимит сегодня/)).toBeNull();
      // From the limit's heading to the tab row no other words are drawn: no line, and no row kept empty for one.
      const drawn = drawnOrder();
      expect(drawn).toContain("today-tabs");
      expect(drawn.slice(drawn.indexOf("Сегодня можно"), drawn.indexOf("today-tabs")).filter((d) => /[А-Яа-яЁё]/.test(d))).toEqual(["Сегодня можно"]);
      expect(calendar).not.toHaveBeenCalled();
    });

    it("a streak is not said either, nor a word about the days before", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ date: "2026-11-05", streak: 5 })) }));
      await screen.findByRole("tab", { name: "Ноябрь" });
      await act(async () => undefined);
      expect(screen.queryByTestId("day-phrase")).toBeNull();
      expect(screen.queryByText(/Вчера|позавчера|новый день|дней в лимите/)).toBeNull();
    });

    it("a waiting question is not said under the sum: it stands in «Для вас» (СБ6)", async () => {
      const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions })) });
      await renderWith(<Today onOpenActivity={noop} />, api);
      expect(await screen.findByText("Пришло на Binance?")).toBeTruthy();
      expect(screen.queryByTestId("day-phrase")).toBeNull();
      expect(screen.queryByText(/ждёт ответа|ждут ответа/)).toBeNull();
    });

    it("a payment due tomorrow is not the phrase (ЧЛ6): the «Платежи» section says «завтра», and a tap there opens how it was paid", async () => {
      const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-11-03", kind: "obligation", currency: "UAH" }];
      const runway = { ...todayFixture().runway!, events: [{ id: "1", date: "2026-11-03", name: "Квартплата", amount: 1_700_000 }] };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })) }));
      await openTab("Платежи");
      await fireEvent.press(await screen.findByRole("button", { name: "Квартплата, завтра, 17\u00A0000\u00A0₴: отметить оплату" }));
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
      expect(screen.queryByText(/Завтра платёж/)).toBeNull();
      expect(screen.queryByText(/учтён в лимите/)).toBeNull();
    });

    it("a payment due today is the line under the sum, and opens «Оплачено» for it; the section says «сегодня» in sand (Н1в)", async () => {
      const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-11-02", kind: "obligation", currency: "UAH" }];
      const runway = { ...todayFixture().runway!, events: [{ id: "1", date: "2026-11-02", name: "Квартплата", amount: 1_700_000 }] };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })) }));
      const line = await screen.findByRole("button", { name: "Сегодня платёж: Квартплата, 17\u00A0000\u00A0₴" });
      // The tab is not changed by it.
      expect(screen.getByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
      await fireEvent.press(line);
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
      expect(screen.getByText(/^17 000 ₴ · /)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Оплачено" })).toBeNull());
      await openTab("Платежи");
      const section = within(await screen.findByTestId("payments-section"));
      expect(section.getByText("2 ноя")).toBeTruthy();
      expect(StyleSheet.flatten(section.getByText("сегодня").props.style).color).toBe(tokens.color.limit.low);
    });

    it("several payments due today: one line with their count and sum, which opens the «Платежи» tab (Н1в)", async () => {
      const events = [
        { id: "1", date: "2026-11-02", name: "Квартплата", amount: 1_700_000 },
        { id: "2", date: "2026-11-02", name: "Интернет", amount: 40_000 },
        { id: "3", date: "2026-11-05", name: "Телефон", amount: 25_000 },
      ];
      const upcoming = events.map((e) => ({ id: e.id, name: e.name, amount: e.amount, dueOn: e.date, kind: "obligation", currency: "UAH" }));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway: { ...todayFixture().runway!, events } })) }));
      const line = await screen.findByRole("button", { name: "Сегодня 2 платежа: 17\u00A0400\u00A0₴" });
      expect(screen.getByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
      await fireEvent.press(line);
      expect(screen.getByRole("tab", { name: "Платежи", selected: true })).toBeTruthy();
      expect(screen.getByTestId("payments-section")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Оплачено" })).toBeNull();
      // The line stays: the payments are still to be paid.
      expect(screen.getByRole("button", { name: "Сегодня 2 платежа: 17\u00A0400\u00A0₴" })).toBeTruthy();
    });

    it("several payments due today with no «Платежи» tab (no income date): the first is named and opens «Оплачено»", async () => {
      const events = [
        { id: "1", date: "2026-11-02", name: "Квартплата", amount: 1_700_000 },
        { id: "2", date: "2026-11-02", name: "Интернет", amount: 40_000 },
      ];
      const upcoming = events.map((e) => ({ id: e.id, name: e.name, amount: e.amount, dueOn: e.date, kind: "obligation", currency: "UAH" }));
      const runway = { ...todayFixture().runway!, incomeOn: null, events };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })) }));
      await fireEvent.press(await screen.findByRole("button", { name: "Сегодня платёж: Квартплата, 17\u00A0000\u00A0₴" }));
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: "Платежи" })).toBeNull();
    });

    it("a tax due today is not the line: «Платежи» does not show it either", async () => {
      const upcoming = [{ id: "5", name: "Налог за 3 кв.", amount: 1_200_000, dueOn: "2026-11-02", kind: "tax", currency: "UAH" }];
      const runway = { ...todayFixture().runway!, events: [] };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })) }));
      await screen.findByRole("tab", { name: "Ноябрь" });
      await act(async () => undefined);
      expect(screen.queryByTestId("day-phrase")).toBeNull();
      expect(screen.queryByText(/Сегодня платёж|Налог/)).toBeNull();
    });

    it("the plan that is needed is the line, and opens the plan", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state: bridgeState() })) }));
      await fireEvent.press(await screen.findByRole("button", { name: "Нужен план до дохода. Это пара минут: выберите сумму на день." }));
      expect(await screen.findByLabelText("Сумма в день")).toBeTruthy();
    });

    it("the line is one centred button with a quiet chevron at its end, tall enough to press", async () => {
      const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-10-28", kind: "obligation", currency: "UAH" }];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming })) }));
      const TEXT = "Квартплата ждёт с 28 окт. Отметьте, если уже оплачено.";
      const row = await screen.findByTestId("day-phrase");
      expect(row.props.accessibilityRole).toBe("button");
      expect(row.props.accessibilityLabel).toBe(TEXT);
      const style = StyleSheet.flatten(row.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
      expect(style).toMatchObject({ flexDirection: "row", alignItems: "center", justifyContent: "center" });
      expect(StyleSheet.flatten(within(row).getByText(TEXT).props.style)).toMatchObject({ textAlign: "center", color: tokens.color.fg.default });
      expect(within(row).getByTestId("day-phrase-chevron", HIDDEN)).toBeTruthy();
      // One line under the sum, never two.
      expect(screen.getAllByTestId("day-phrase")).toHaveLength(1);
    });

    it("an overdue payment comes first of all, and opens «Оплачено» for it", async () => {
      const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-10-28", kind: "obligation", currency: "UAH" }];
      const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, questions })) }));
      await fireEvent.press(await screen.findByText("Квартплата ждёт с 28 окт. Отметьте, если уже оплачено."));
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    });

    it("an overdue payment in the section: its real day at the left and «ждёт с …» in sand, never «просрочен»", async () => {
      // The runway puts an overdue payment on today; `upcoming` keeps the day it was due.
      const upcoming = [
        { id: "2", name: "Интернет", amount: 35_000, dueOn: "2026-11-04", kind: "obligation", currency: "UAH" },
        { id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-10-28", kind: "obligation", currency: "UAH" },
      ];
      const events = [
        { id: "2", date: "2026-11-04", name: "Интернет", amount: 35_000 },
        { id: "1", date: "2026-11-02", name: "Квартплата", amount: 1_700_000 },
      ];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway: { ...todayFixture().runway!, events } })) }));
      await openTab("Платежи");
      const waits = await screen.findByText("ждёт с 28 окт");
      expect(StyleSheet.flatten(waits.props.style).color).toBe(tokens.color.limit.low);
      const section = within(screen.getByTestId("payments-section"));
      expect(within(section.getByTestId("panel-figure")).getByText("17\u00A0350\u00A0₴")).toBeTruthy();
      expect(section.getByLabelText("Платежи, 2 до дохода · 17\u00A0350\u00A0₴")).toBeTruthy();
      expect(section.getByText("28 окт")).toBeTruthy();
      const names = section.getAllByText(/^(Квартплата|Интернет)$/).map((t) => t.props.children);
      expect(names).toEqual(["Квартплата", "Интернет"]);
      expect(screen.queryByText(/просроч/i)).toBeNull();
      await fireEvent.press(section.getByRole("button", { name: "Квартплата, ждёт с 28 окт, 17\u00A0000\u00A0₴: отметить оплату" }));
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    });

    it("a row of «Платежи» opens how that payment was paid", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      await openTab("Платежи");
      await fireEvent.press(await screen.findByRole("button", { name: "Квартплата, через 4 дня, 17\u00A0000\u00A0₴: отметить оплату" }));
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
      // The sheet is for that payment: its amount and day stand under the name.
      expect(screen.getByText(/^17 000 ₴ · /)).toBeTruthy();
    });

    it("no payments before the income: no «Платежи» tab", async () => {
      const runway = { ...todayFixture().runway!, events: [] };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway, upcoming: [] })) }));
      await screen.findByRole("tab", { name: "Ноябрь" });
      expect(tabNames()).toEqual(["До дохода", "Ноябрь"]);
      expect(screen.queryByText("Ближайший платёж")).toBeNull();
      expect(screen.queryByText("Платежи")).toBeNull();
      expect(screen.queryByTestId("payments-section")).toBeNull();
    });

    it("no income date: no «Платежи» tab, and since ЯВ20б no chart either: the «До дохода» tab holds the line about the date", async () => {
      const runway = { ...todayFixture().runway!, incomeOn: null };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway })) }));
      expect(await screen.findByTestId("income-date-line")).toBeTruthy();
      expect(screen.queryByText("Платежи")).toBeNull();
      expect(screen.queryByTestId("runway-chart", HIDDEN)).toBeNull();
    });

    it("the notes stand right under the panel, whatever tab is chosen (Н1б)", async () => {
      const badCases = [{ id: "low:1", text: "Заметка о деньгах." }];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ badCases })) }));
      await screen.findByRole("tab", { name: "Ноябрь" });
      const order = () => {
        const texts = screen.getAllByText(/./).map((t) => t.props.children);
        return (t: string) => {
          const at = texts.lastIndexOf(t);
          expect(at).toBeGreaterThan(-1);
          return at;
        };
      };
      let at = order();
      expect(at("Ноябрь")).toBeLessThan(at("останется к доходу, 7 ноя"));
      expect(at("останется к доходу, 7 ноя")).toBeLessThan(at("Заметка о деньгах."));
      await openTab("Платежи");
      at = order();
      expect(at("Ноябрь")).toBeLessThan(at("до дохода"));
      expect(at("17\u00A0000\u00A0₴")).toBeLessThan(at("Заметка о деньгах."));
      await openTab("Ноябрь");
      at = order();
      expect(at("Ноябрь")).toBeLessThan(at("потрачено"));
      expect(at("3\u00A0200\u00A0₴")).toBeLessThan(at("Заметка о деньгах."));
      // The note is the last thing of the panel: under it stands only the place of «Для вас» (СБ6).
      expect(at("Заметка о деньгах.")).toBe(screen.getAllByText(/./).length - 2);
      expect(at("На сегодня всё")).toBe(screen.getAllByText(/./).length - 1);
    });

    it("a payment `upcoming` does not list is shown but opens nothing", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming: [] })) }));
      await openTab("Платежи");
      expect(await screen.findByLabelText("Квартплата, через 4 дня, 17\u00A0000\u00A0₴")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Квартплата, через 4 дня/ })).toBeNull();
    });

    describe("more than three payments", () => {
      const events = [
        { id: "1", date: "2026-11-03", name: "Квартплата", amount: 1_700_000 },
        { id: "2", date: "2026-11-04", name: "Интернет", amount: 35_000 },
        { id: "3", date: "2026-11-05", name: "Рассрочка", amount: 445_000 },
        { id: "4", date: "2026-11-06", name: "Телефон", amount: 25_000 },
        { id: "5", date: "2026-11-06", name: "Спортзал", amount: 100_000 },
      ];
      const many = () =>
        todayFixture({
          runway: { ...todayFixture().runway!, events },
          upcoming: events.map((e) => ({ id: e.id, name: e.name, amount: e.amount, dueOn: e.date, kind: "obligation", currency: "UAH" })),
        });

      it("three are rows, the figure counts them all, and «Ещё N · ₴сумма» opens the plan", async () => {
        const onOpenPlan = jest.fn();
        await renderWith(<Today onOpenActivity={noop} onOpenPlan={onOpenPlan} />, fakeApi({ today: jest.fn(async () => many()) }));
        await openTab("Платежи");
        const section = within(screen.getByTestId("payments-section"));
        expect(within(section.getByTestId("panel-figure")).getByText("23\u00A0050\u00A0₴")).toBeTruthy();
        expect(section.getByLabelText("Платежи, 5 до дохода · 23\u00A0050\u00A0₴")).toBeTruthy();
        expect(section.getAllByRole("button", { name: /: отметить оплату$/ })).toHaveLength(3);
        expect(section.queryByText("Телефон")).toBeNull();
        expect(section.queryByText("Спортзал")).toBeNull();
        await fireEvent.press(section.getByRole("button", { name: "Ещё 2 · 1\u00A0250\u00A0₴" }));
        expect(onOpenPlan).toHaveBeenCalledTimes(1);
      });

      it("without a way to the plan «Ещё» is plain text", async () => {
        await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => many()) }));
        await openTab("Платежи");
        expect(await screen.findByText("Ещё 2 · 1\u00A0250\u00A0₴")).toBeTruthy();
        expect(screen.queryByRole("button", { name: /^Ещё/ })).toBeNull();
      });

      it("the second row opens «Оплачено» for its own payment", async () => {
        await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => many()) }));
        await openTab("Платежи");
        await fireEvent.press(await screen.findByRole("button", { name: "Интернет, через 2 дня, 350\u00A0₴: отметить оплату" }));
        expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
        expect(screen.getByText(/^350 ₴ · /)).toBeTruthy();
      });
    });

    it("a payment further away is reached through its day on the graph", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      const chart = await screen.findByTestId("runway-chart");
      await fireEvent(chart, "layout", { nativeEvent: { layout: { width: 400, height: 112 } } });
      await fireEvent(chart, "responderGrant", { nativeEvent: { locationX: 320 } });
      await fireEvent.press(screen.getByRole("button", { name: "Квартплата, 17\u00A0000\u00A0₴: отметить оплату" }));
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    });

    it("a loan past its return date is named before the questions, and a tap opens the loans (Б7)", async () => {
      const loansDue = [{ id: 7, amount: 500_000, dueOn: "2026-10-30" }];
      const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
      const api = fakeApi({
        today: jest.fn(async () => todayFixture({ loansDue, questions })),
        loanHistory: jest.fn(async () => loanHistoryFixture({ open: [loanFixture({ dueOn: "2026-10-30" })] })),
      });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await fireEvent.press(await screen.findByText("Займ 5\u00A0000\u00A0₴ ждёт возврата с 30 окт. Отметьте, если уже вернули."));
      expect(await screen.findByText("Займы")).toBeTruthy();
      expect(await screen.findByRole("button", { name: "Отметить возврат: Друг" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByText("Займы")).toBeNull());
    });

    it("a loan due today is said to be inside the limit (Б7)", async () => {
      const loansDue = [{ id: 7, amount: 500_000, dueOn: "2026-11-02" }];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ loansDue })) }));
      await fireEvent.press(await screen.findByText("Сегодня срок вернуть займ 5\u00A0000\u00A0₴. Он уже учтён в лимите."));
      expect(await screen.findByText("Займы")).toBeTruthy();
    });

    describe("today's observation has left for «Итоги» (Н1д)", () => {
      // A week's spike: one that «Итоги» do say on the fixture's day, 2 November.
      const spike = { kind: "spike" as const, period: "week" as const, category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-10-27", to: "2026-11-02" };
      const subs = { kind: "subscriptions" as const, period: null, category: null, spent: null, usual: null, amount: 51_900, from: "2026-11-02", to: "2026-11-08" };
      const subscriptions = { monthly: 51_900, items: [{ key: "00000000000000a1", name: "Netflix", amount: 34_900, lastDate: "2026-10-22", raisedBy: 0, missed: 0 }] };
      const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
      const state = todayFixture().state;
      const pace = { avgDaily: 460_000, runOutOn: "2026-11-04", incomeOn: "2026-11-07" };
      const late = { id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-10-28", kind: "obligation", currency: "UAH" };
      const NOTICED = /Кафе и рестораны за неделю|спишутся подписки/;

      for (const [name, today, phrase] of [
        ["an ordinary day", todayFixture({ upcoming: [] }), null],
        // A question is a card of «Для вас», not the line under the sum (СБ6).
        ["a day with a question", todayFixture({ upcoming: [], questions }), null],
        ["a day with a payment that waits", todayFixture({ upcoming: [late] }), "Квартплата ждёт с 28 окт. Отметьте, если уже оплачено."],
        ["a hard day", todayFixture({ upcoming: [], pace }), null],
        ["an overspent day", todayFixture({ upcoming: [], state: { ...state, leftToday: -12_000, level: 0 } }), null],
      ] as const) {
        for (const o of [spike, subs]) {
          it(`${name}, the server has ${o.kind}: it is not said, not asked for and not marked shown`, async () => {
            const api = fakeApi({
              today: jest.fn(async () => today),
              observation: jest.fn(async () => o),
              observationShown: jest.fn(async () => o),
              insights: jest.fn(async () => insightsFixture({ subscriptions })),
            });
            await renderWith(<Today onOpenActivity={noop} />, api);
            await screen.findByRole("tab", { name: "Ноябрь" });
            await act(async () => undefined);
            expect(screen.queryByText(NOTICED)).toBeNull();
            // The line under the sum is only the day's own request, when there is one.
            if (phrase === null) expect(screen.queryByTestId("day-phrase")).toBeNull();
            else expect(screen.getByTestId("day-phrase").props.accessibilityLabel).toBe(phrase);
            expect(api.observation).not.toHaveBeenCalled();
            expect(api.observationShown).not.toHaveBeenCalled();
            expect(screen.queryByRole("button", { name: "Не показывать такое" })).toBeNull();
          });
        }
      }
    });

    it("a quiet day says nothing", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      await screen.findByText("Сегодня можно");
      expect(screen.queryByText(/^Вчера/)).toBeNull();
      expect(screen.queryByText(/ждёт/)).toBeNull();
      expect(screen.queryByTestId("day-phrase")).toBeNull();
    });
  });

  it("keeps Today for today: no goal invitation, also with cached data from before goals existed", async () => {
    const old = todayFixture();
    delete (old as Partial<typeof old>).goals;
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old) }));
    await screen.findByText("Сегодня можно");
    expect(screen.queryByRole("button", { name: "Добавить цель" })).toBeNull();
  });

  it("states an overspent day calmly, in the ordinary colour", async () => {
    const state = { ...todayFixture().state, leftToday: -12000, level: 0 };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
    const amount = await screen.findByText("0\u00A0₴");
    expect(StyleSheet.flatten(amount.props.style).color).toBe(tokens.color.fg.default);
    expect(screen.queryByText(/превыш|перерасход|красн/i)).toBeNull();
  });

  it("always shows the limit's arc, whatever look the server still has saved", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ limitVisual: "ring" })) }));
    await screen.findByText("Сегодня можно");
    expect(levelOf()).toBe("arc:ok:0.72");
  });

  describe("limit states", () => {
    const withState = (over: Partial<DailyStateDto>) => {
      const fixture = todayFixture();
      return fakeApi({ today: jest.fn(async () => ({ ...fixture, state: { ...fixture.state, ...over } })) });
    };

    it("spending with no limit yet is not called going over a limit", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 0, leftToday: -60100, level: 0 }));
      expect(await screen.findByText("Сегодня можно")).toBeTruthy();
      expect(screen.queryByText("Сегодня больше лимита")).toBeNull();
      expect(screen.getByText("0\u00A0₴")).toBeTruthy();
      expect(screen.getByText("Потрачено 601\u00A0₴")).toBeTruthy();
    });

    it("overspent looks like any day: nothing left today, the spending quietly below, tomorrow again", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 95000, leftToday: -60100, level: 0 }));
      const heading = await screen.findByText("Сегодня можно");
      expect(StyleSheet.flatten(heading.props.style).color).not.toBe(tokens.color.status.danger);
      expect(screen.getByText("0\u00A0₴")).toBeTruthy();
      // Owner, 9 and 22 November: no red words on an overspent day, only the spark (of the strip then, of the arc now); no overspend amount.
      // ЯМ1: on a 0 ₴ day only tomorrow's limit; what was spent is left out.
      const line = screen.getByText("завтра снова 950\u00A0₴");
      expect(screen.queryByText(/потрачено/)).toBeNull();
      expect(StyleSheet.flatten(line.props.style).color).toBe(tokens.color.fg.subtle);
      expect(screen.queryByText(/на 601 ₴|больше$/)).toBeNull();
      expect(levelOf()).toBe("arc:over:0");
      expect(screen.queryByText(/больше лимита|Сверх/)).toBeNull();
      expect(screen.queryByText(/^\+/)).toBeNull();
      expect(screen.queryByText(/−/)).toBeNull();
      expect(screen.getByLabelText("Сегодня можно 0\u00A0₴, завтра снова 950\u00A0₴")).toBeTruthy();
    });

    it("exactly used up: the limit is used, nothing over it", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 95000, leftToday: 0, level: 0 }));
      expect(await screen.findByText("Сегодня можно")).toBeTruthy();
      expect(screen.getByText("0\u00A0₴")).toBeTruthy();
      // Я2 said the limit once, as «завтра снова»; ЯМ1 (the owner's mockup) leaves out what was spent as well.
      expect(screen.getByText("завтра снова 950\u00A0₴")).toBeTruthy();
      expect(screen.queryByText(/потрачено/)).toBeNull();
      expect(screen.getByLabelText("Сегодня можно 0\u00A0₴, завтра снова 950\u00A0₴")).toBeTruthy();
    });

    it("the arc is empty when nothing is left, whatever level the server sends", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 95000, leftToday: -100, level: 0.4 }));
      await screen.findByText("Сегодня можно");
      // Nothing left: the arc is empty and only its spark is red; the words stay calm.
      expect(levelOf()).toBe("arc:over:0");
    });

    it("used up exactly: the arc says nothing is left, the words stay calm and white", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 95000, leftToday: 0, level: 0 }));
      const heading = await screen.findByText("Сегодня можно");
      expect(levelOf()).toBe("arc:over:0");
      expect(StyleSheet.flatten(heading.props.style).color).not.toBe(tokens.color.status.danger);
    });

    it("a quarter or less left turns the spark to low", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 200000, leftToday: 30000, level: 0.15 }));
      await screen.findByText("Сегодня можно");
      expect(levelOf()).toBe("arc:low:0.15");
    });

    describe("the day the shortage came on", () => {
      const start = (over: Partial<DailyStateDto> = {}) => withState({ ...bridgeState(), level: 0, ...over });

      describe("while the day still runs on the limit it began with", () => {
        const morningLimit = (over: Partial<DailyStateDto> = {}) =>
          start({ dailyLimit: 100000, leftToday: -1000000, shortageStart: { nextLimit: 45000 }, ...over });

        it("has a sand spark and says when the new limit starts, with no comparison of what is already spent", async () => {
          await renderWith(<Today onOpenActivity={noop} />, morningLimit());
          expect(await screen.findByText("Новый лимит 450\u00A0₴ действует с завтра")).toBeTruthy();
          expect(levelOf()).toBe("arc:low:0");
          expect(screen.getByText("0\u00A0₴")).toBeTruthy();
          expect(screen.queryByText(/потрачено/i)).toBeNull();
          expect(screen.queryByText(/завтра снова/)).toBeNull();
          expect(screen.queryByText(/(?<!\d ?)1 000 ₴/)).toBeNull();
          expect(screen.queryByText(/−/)).toBeNull();
          expect(screen.getByLabelText("Сегодня можно 0\u00A0₴. Новый лимит 450\u00A0₴ действует с завтра")).toBeTruthy();
          // Н1б: the line about holding the limit left the screen; no limit is named under «До дохода».
          expect(screen.queryByText(/если держаться/i)).toBeNull();
        });

        it("with some of the morning limit left, shows it and stays sand", async () => {
          await renderWith(<Today onOpenActivity={noop} />, morningLimit({ leftToday: 60000, level: 0.6 }));
          expect(await screen.findByText("Новый лимит 450\u00A0₴ действует с завтра")).toBeTruthy();
          expect(screen.getByText("600\u00A0₴")).toBeTruthy();
          expect(levelOf()).toBe("arc:low:0.6");
        });
      });

      describe("once the day's limit already is the new one", () => {
        const newLimit = (over: Partial<DailyStateDto> = {}) => start({ dailyLimit: 45000, leftToday: 15000, level: 0.33, shortageStart: {}, ...over });

        it("does not say the limit starts tomorrow: nothing under the amount as on any day, the amount is honest, the spark is sand", async () => {
          await renderWith(<Today onOpenActivity={noop} />, newLimit());
          expect(await screen.findByText("150\u00A0₴")).toBeTruthy();
          expect(screen.queryByText(/потрачено/i)).toBeNull();
          expect(levelOf()).toBe("arc:low:0.33");
          expect(screen.queryByText(/действует с завтра/)).toBeNull();
          expect(screen.getByLabelText("Сегодня можно 150\u00A0₴, из 450\u00A0₴ на день")).toBeTruthy();
        });

        it("over the new limit there is still no red that day", async () => {
          await renderWith(<Today onOpenActivity={noop} />, newLimit({ leftToday: -31000, level: 0 }));
          expect(await screen.findByText("завтра снова 450\u00A0₴")).toBeTruthy();
          expect(screen.queryByText(/больше$/)).toBeNull();
          expect(screen.getByText("0\u00A0₴")).toBeTruthy();
          expect(levelOf()).toBe("arc:low:0");
          expect(screen.queryByText(/действует с завтра/)).toBeNull();
        });
      });

      it("with no limit yet the arc is its track alone, with no spark, and there is no word about tomorrow", async () => {
        await renderWith(<Today onOpenActivity={noop} />, start({ dailyLimit: 0, leftToday: 0, shortageStart: { nextLimit: 45000 } }));
        expect(await screen.findByText("Лимит появится, когда вы подтвердите план.")).toBeTruthy();
        expect(levelOf()).toBe("arc:none:0");
        expect(screen.queryByText(/действует с завтра/)).toBeNull();
      });

      it("the next day is an ordinary one: over the limit is red again", async () => {
        await renderWith(<Today onOpenActivity={noop} />, start({ dailyLimit: 45000, leftToday: -31000 }));
        expect(await screen.findByText("завтра снова 450\u00A0₴")).toBeTruthy();
        expect(levelOf()).toBe("arc:over:0");
        expect(screen.queryByText(/действует с завтра/)).toBeNull();
      });
    });

    it("no limit: the arc's track alone, no spark", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 0, leftToday: 0, level: 0 }));
      await screen.findByText("Сегодня можно");
      expect(levelOf()).toBe("arc:none:0");
    });

    it("the arc shows how much of the day is left; what was spent is not written on the screen (Н1а)", async () => {
      await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 200000, leftToday: 124000, level: 0.62 }));
      expect(await screen.findByText("1\u00A0240\u00A0₴")).toBeTruthy();
      expect(screen.queryByText(/потрачено/i)).toBeNull();
      expect(screen.getByLabelText("Сегодня можно 1\u00A0240\u00A0₴, из 2\u00A0000\u00A0₴ на день")).toBeTruthy();
      expect(levelOf()).toBe("arc:ok:0.62");
    });

    it("the limit card itself opens the calendar; no week row on the screen", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ streak: 5 })) }));
      await screen.findByText("Сегодня можно");
      expect(screen.queryAllByTestId(/^week-day-/)).toHaveLength(0);
      await openCalendar();
      expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
    });
  });

  describe("the bell", () => {
    it("carries the number of questions and opens them", async () => {
      const questions = [
        { id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" },
        { id: "income_date:5", kind: "income_date" as const, text: "Когда ожидается следующий доход?" },
      ];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
      const bell = await screen.findByRole("button", { name: "Вопросы: 2" });
      expect(within(bell).getByText("2")).toBeTruthy();
      await fireEvent.press(bell);
      expect(await list().findByText("Пришло на Binance?")).toBeTruthy();
    });

    it("with nothing to answer it stays in its place but opens nothing (Я9)", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      const bell = await screen.findByLabelText("Вопросов нет");
      expect(screen.queryByRole("button", { name: /^Вопрос/ })).toBeNull();
      await fireEvent.press(bell);
      expect(screen.queryByText("Вопросы")).toBeNull();
    });
  });

  describe("refreshing", () => {
    const control = () => screen.getByTestId("today-scroll").props.refreshControl.props as { refreshing: boolean; onRefresh: () => void };

    it("a background refetch never shows the spinner", async () => {
      let finish: (v: ReturnType<typeof todayFixture>) => void = noop;
      const today = jest.fn(async () => todayFixture());
      const api = fakeApi({ today });
      const client = makeClient();
      await renderWith(<Today onOpenActivity={noop} />, api, client);
      await screen.findByText("Сегодня можно");
      today.mockImplementationOnce(() => new Promise((r) => (finish = r)));
      await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
      expect(control().refreshing).toBe(false);
      await act(async () => finish(todayFixture()));
    });

    it("a pull shows it until the data arrives", async () => {
      let finish: (v: ReturnType<typeof todayFixture>) => void = noop;
      const today = jest.fn(async () => todayFixture());
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today }));
      await screen.findByText("Сегодня можно");
      today.mockImplementationOnce(() => new Promise((r) => (finish = r)));
      await act(async () => control().onRefresh());
      expect(control().refreshing).toBe(true);
      await act(async () => finish(todayFixture()));
      await waitFor(() => expect(control().refreshing).toBe(false));
    });
  });

  describe("loans stay in Plan", () => {
    const bankLoan = { id: "loan:1", text: "Займ 5\u00A0000\u00A0₴ от 1 ноя. В таком темпе хватит до 18 ноя.", repayLoan: { id: 1, remaining: 500_000, receivedOn: "2026-11-01" } };
    const handLoan = { id: "loan:7", text: "Займ 10\u00A0₴ от 03.11", removableLoanId: 7, repayLoan: { id: 7, remaining: 1000 } };
    // An older server named the loan without the fields for the actions.
    const plainLoan = { id: "loan:9", text: "Взят займ 5\u00A0000\u00A0₴ (02.11): столько не хватало." };
    const overPlan = { id: "bridge_over_plan:1", text: "Минус на картах больше, чем в плане до дохода, на 100\u00A0₴." };

    it("a loan the server still sends is not shown on Today, and nothing there repays or deletes it", async () => {
      const badCases = [bankLoan, handLoan, plainLoan];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ badCases })) }));
      await screen.findByText("Сегодня можно");
      for (const b of badCases) expect(screen.queryByText(b.text)).toBeNull();
      expect(screen.queryByText(/Займ/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /Отметить возврат|Удалить|Убрать/ })).toBeNull();
    });

    it("the note that the minus went over the plan stays, with no actions, also next to loans", async () => {
      const badCases = [bankLoan, overPlan, handLoan];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ badCases })) }));
      expect(await screen.findByText(overPlan.text)).toBeTruthy();
      expect(screen.queryByText(/Займ/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /Отметить возврат|Удалить|Убрать/ })).toBeNull();
    });
  });

  describe("the limit calendar", () => {
    const november = () => ({
      calendar: jest.fn(async (month: string) =>
        calendarFixture({
          month,
          today: "2026-11-05",
          streak: 2,
          days:
            month !== "2026-11"
              ? []
              : [
                  { date: "2026-11-01", limit: 100_000, spent: 80_000, status: "within" as const },
                  { date: "2026-11-02", limit: 100_000, spent: 120_000, status: "over" as const },
                  { date: "2026-11-03", limit: 100_000, spent: 160_000, status: "far_over" as const },
                  { date: "2026-11-04", limit: null, spent: 5_000, status: "no_limit" as const },
                  { date: "2026-11-05", limit: 100_000, spent: 10_000, status: "today" as const },
                ],
        }),
      ),
    });
    const flat = (name: string) => StyleSheet.flatten(screen.getByRole("button", { name: new RegExp(`^${name}`) }).props.style);
    const openIt = async (over = {}) => {
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ date: "2026-11-05", streak: 2 })), ...november(), ...over });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openCalendar();
      // Н4: it opens on the last five weeks, 5 October – 8 November.
      await screen.findByText("Октябрь – ноябрь 2026");
      await screen.findByRole("button", { name: /^1 ноября/ });
      return api;
    };

    it("names the streak in the right word form", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ streak: 5 })) }));
      expect((await screen.findByRole("button", { name: /^Сегодня можно/ })).props.accessibilityHint).toBe("Открывает календарь. Серия: 5 дней в лимите");
    });

    it("says the limit section opens the calendar while there is no streak (ЯМ7)", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      expect((await screen.findByRole("button", { name: /^Сегодня можно/ })).props.accessibilityHint).toBe("Открывает календарь");
    });

    const dot = (date: string) => screen.queryByTestId(`calendar-dot-${date}`);

    it("marks a day within the limit with its colour, and any day over it with one quiet grey dot (А24)", async () => {
      await openIt();
      expect(StyleSheet.flatten(dot("2026-11-01")!.props.style).backgroundColor).toBe(tokens.color.calendar.within);
      expect(StyleSheet.flatten(dot("2026-11-02")!.props.style).backgroundColor).toBe(tokens.color.fg.subtle);
      expect(StyleSheet.flatten(dot("2026-11-03")!.props.style).backgroundColor).toBe(tokens.color.fg.subtle);
      expect(screen.getByRole("button", { name: "1 ноября: в лимите" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "2 ноября: больше лимита" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "3 ноября: больше лимита" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "4 ноября: лимита не было" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "5 ноября: сегодня" })).toBeTruthy();
    });

    describe("the day the shortage came on", () => {
      const days = [
        { date: "2026-11-01", limit: 100_000, spent: 80_000, status: "within" as const },
        { date: "2026-11-02", limit: null, spent: 1_100_000, status: "no_limit" as const, shortageStart: true as const },
        { date: "2026-11-03", limit: 45_000, spent: 70_000, status: "far_over" as const },
        { date: "2026-11-05", limit: 45_000, spent: 0, status: "today" as const },
      ];
      const calendar = jest.fn(async (month: string) => calendarFixture({ month, today: "2026-11-05", days: month === "2026-11" ? days : [] }));

      it("is grey: a quiet number, no dot, and words that do not judge it", async () => {
        await openIt({ calendar });
        expect(dot("2026-11-02")).toBeNull();
        const day = screen.getByRole("button", { name: "2 ноября: изменился лимит" });
        expect(StyleSheet.flatten(within(day).getByText("2").props.style).color).toBe(tokens.color.fg.subtle);
        expect(StyleSheet.flatten(dot("2026-11-03")!.props.style).backgroundColor).toBe(tokens.color.fg.subtle);
      });

      it("tapped, tells what was spent and why the day is not rated", async () => {
        await openIt({ calendar });
        await fireEvent.press(screen.getByRole("button", { name: "2 ноября: изменился лимит" }));
        expect(screen.getByText("2 ноя: потрачено 11\u00A0000\u00A0₴. В этот день изменился лимит, день без оценки.")).toBeTruthy();
        expect(screen.getByLabelText("2 ноября: потрачено 11\u00A0000\u00A0₴. В этот день изменился лимит, день без оценки.")).toBeTruthy();
        expect(screen.queryByText(/лимита не было/)).toBeNull();
      });
    });

    it("has no red anywhere, and a legend of two: within and over the limit (А24)", async () => {
      // Every text on the screen is looked at, the ones behind the calendar too. «Платежи» there says «завтра» in sand
      // for a payment at the door (ЧЛ6), so this day has no payments: the test is about the calendar's own colours.
      const runway = { ...todayFixture().runway!, events: [] };
      await openIt({ today: jest.fn(async () => todayFixture({ date: "2026-11-05", streak: 2, runway })) });
      expect(screen.getByText("в лимите")).toBeTruthy();
      expect(screen.getByText("больше лимита")).toBeTruthy();
      expect(screen.queryByText(/сверх|150%/)).toBeNull();
      const red = [tokens.color.calendar.farOver, tokens.color.calendar.over, tokens.color.status.danger, tokens.color.limit.over];
      const marks = [...screen.getAllByTestId(/^calendar-dot-/), ...screen.getAllByTestId("calendar-legend-dot")];
      expect(marks.length).toBe(5);
      for (const m of marks) expect(red).not.toContain(StyleSheet.flatten(m.props.style).backgroundColor);
      for (const t of screen.getAllByText(/./)) expect(red).not.toContain(StyleSheet.flatten(t.props.style)?.color);
    });

    it("puts no dot on a day without a limit or on today", async () => {
      await openIt();
      expect(dot("2026-11-04")).toBeNull();
      expect(dot("2026-11-05")).toBeNull();
    });

    const ring = (date: string) => StyleSheet.flatten(screen.getByTestId(`calendar-day-${date}`).props.style);

    it("does not fill a day: the colour is only in the dot", async () => {
      await openIt();
      for (const d of ["01", "02", "03", "04", "05"]) expect(ring(`2026-11-${d}`).backgroundColor).toBeUndefined();
      for (const day of ["1 ноября", "2 ноября", "3 ноября", "4 ноября", "5 ноября"]) expect(flat(day).backgroundColor).toBeUndefined();
    });

    it("rings today thinly and the picked day brighter", async () => {
      await openIt();
      expect(ring("2026-11-05")).toMatchObject({ borderWidth: 1, borderColor: tokens.color.fg.subtle });
      expect(ring("2026-11-02").borderWidth).toBeUndefined();
      await fireEvent.press(screen.getByRole("button", { name: "2 ноября: больше лимита" }));
      expect(ring("2026-11-02")).toMatchObject({ borderWidth: 1, borderColor: tokens.color.fg.default });
      expect(ring("2026-11-05").borderColor).toBe(tokens.color.fg.subtle);
      await fireEvent.press(screen.getByRole("button", { name: "5 ноября: сегодня" }));
      expect(ring("2026-11-05")).toMatchObject({ borderWidth: 1, borderColor: tokens.color.fg.default });
      expect(ring("2026-11-02").borderWidth).toBeUndefined();
    });

    it("keeps every day a button of the minimum touch size", async () => {
      await openIt();
      for (const day of ["1 ноября", "4 ноября", "5 ноября"]) expect(flat(day).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    });

    it("with a streak the heading's second line is the streak", async () => {
      await openIt();
      expect(screen.getAllByText("Календарь лимитов")).toHaveLength(1);
      expect(screen.getByText("Серия: 2 дня в лимите")).toBeTruthy();
    });

    it("with no streak the heading is said once and has no second line", async () => {
      const calendar = jest.fn(async (month: string) => ({ ...(await november().calendar(month)), streak: 0 }));
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ date: "2026-11-05", streak: 0 })), calendar });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openCalendar();
      await screen.findByRole("button", { name: /^1 ноября/ });
      expect(screen.getAllByText("Календарь лимитов")).toHaveLength(1);
      expect(screen.queryByText(/^Серия/)).toBeNull();
    });

    it("tells a day's figures when it is tapped", async () => {
      await openIt();
      await fireEvent.press(screen.getByRole("button", { name: "2 ноября: больше лимита" }));
      expect(screen.getByText("2 ноя: потрачено 1\u00A0200\u00A0₴ из 1\u00A0000\u00A0₴")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "4 ноября: лимита не было" }));
      expect(screen.getByText("4 ноя: потрачено 50\u00A0₴, лимита не было")).toBeTruthy();
    });

    it("offers a day's operations only once a day is picked, for any day", async () => {
      await openIt();
      expect(screen.queryByRole("button", { name: "Операции дня" })).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "2 ноября: больше лимита" }));
      const link = screen.getByRole("button", { name: "Операции дня" });
      expect(StyleSheet.flatten(link.props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
      await fireEvent.press(screen.getByRole("button", { name: "4 ноября: лимита не было" }));
      expect(screen.getByRole("button", { name: "Операции дня" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "5 ноября: сегодня" }));
      expect(screen.getByRole("button", { name: "Операции дня" })).toBeTruthy();
      // Another month has no picked day yet.
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      expect(await screen.findByText("Октябрь 2026")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Операции дня" })).toBeNull();
    });

    it("«Операции дня» closes the calendar and opens the operations of that day", async () => {
      const onOpenActivity = jest.fn();
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ date: "2026-11-05", streak: 2 })), ...november() });
      await renderWith(<Today onOpenActivity={onOpenActivity} />, api);
      await openCalendar();
      await fireEvent.press(await screen.findByRole("button", { name: "2 ноября: больше лимита" }));
      await fireEvent.press(screen.getByRole("button", { name: "Операции дня" }));
      expect(onOpenActivity).toHaveBeenCalledTimes(1);
      expect(onOpenActivity).toHaveBeenCalledWith("2026-11-02");
      await waitFor(() => expect(screen.queryByText("Октябрь – ноябрь 2026")).toBeNull());
    });

    it("walks back by whole months from the five weeks, and forward no further than the five weeks", async () => {
      const api = await openIt();
      expect(screen.getByRole("button", { name: "Следующий месяц" }).props.accessibilityState.disabled).toBe(true);
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      expect(await screen.findByText("Октябрь 2026")).toBeTruthy();
      await waitFor(() => expect(api.calendar).toHaveBeenCalledWith("2026-10"));
      await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
      expect(await screen.findByText("Сентябрь 2026")).toBeTruthy();
      await waitFor(() => expect(api.calendar).toHaveBeenCalledWith("2026-09"));
      await fireEvent.press(screen.getByRole("button", { name: "Следующий месяц" }));
      expect(await screen.findByText("Октябрь 2026")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Последние пять недель" }));
      expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Следующий месяц" }).props.accessibilityState.disabled).toBe(true);
    });

    describe("at the start of a month (Н4)", () => {
      // 2 December 2026, a Wednesday: the five weeks are 2 November – 6 December.
      const days = (month: string) =>
        month === "2026-11"
          ? Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, limit: 100_000, spent: 50_000, status: "within" as const }))
          : month === "2026-12"
            ? [
                { date: "2026-12-01", limit: 100_000, spent: 50_000, status: "within" as const },
                { date: "2026-12-02", limit: 100_000, spent: 0, status: "today" as const },
              ]
            : [];
      const december = () => jest.fn(async (month: string) => calendarFixture({ month, today: "2026-12-02", streak: 31, days: days(month) }));
      const open = async (calendar = december()) => {
        const api = fakeApi({ today: jest.fn(async () => todayFixture({ date: "2026-12-02", streak: 31 })), calendar });
        await renderWith(<Today onOpenActivity={noop} />, api);
        await openCalendar();
        return api;
      };

      it("on the 2nd the calendar shows the days of the month before, not a month of empty days", async () => {
        const api = await open();
        expect(await screen.findByText("Ноябрь – декабрь 2026")).toBeTruthy();
        expect(await screen.findByRole("button", { name: "25 ноября: в лимите" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "2 ноября: в лимите" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "1 декабря: в лимите" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "2 декабря: сегодня" })).toBeTruthy();
        expect(StyleSheet.flatten(dot("2026-11-25")!.props.style).backgroundColor).toBe(tokens.color.calendar.within);
        // Before the five weeks nothing is drawn, after today the days are quiet numbers without a button.
        expect(screen.queryByRole("button", { name: /^1 ноября/ })).toBeNull();
        expect(screen.queryByRole("button", { name: /^3 декабря/ })).toBeNull();
        expect(screen.getAllByRole("button", { name: /^\d+ (ноября|декабря):/ })).toHaveLength(31);
        expect(api.calendar).toHaveBeenCalledWith("2026-11");
        expect(api.calendar).toHaveBeenCalledWith("2026-12");
        expect(screen.getByText("Серия: 31 день в лимите")).toBeTruthy();
      });

      it("a day of the month before is picked like any other", async () => {
        await open();
        await fireEvent.press(await screen.findByRole("button", { name: "25 ноября: в лимите" }));
        expect(screen.getByText("25 ноя: потрачено 500\u00A0₴ из 1\u00A0000\u00A0₴")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Операции дня" })).toBeTruthy();
      });

      it("«‹» opens the whole month before, and «›» comes back to the five weeks", async () => {
        await open();
        await screen.findByRole("button", { name: "25 ноября: в лимите" });
        await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
        expect(await screen.findByText("Ноябрь 2026")).toBeTruthy();
        expect(await screen.findByRole("button", { name: "1 ноября: в лимите" })).toBeTruthy();
        await fireEvent.press(screen.getByRole("button", { name: "Последние пять недель" }));
        expect(await screen.findByText("Ноябрь – декабрь 2026")).toBeTruthy();
      });

      it("on 1 January the five weeks span three months, and the middle one is asked for and drawn too", async () => {
        // 1 January 2027, a Friday: the five weeks are 30 November – 3 January.
        const of = (month: string) =>
          month === "2026-11"
            ? [{ date: "2026-11-30", limit: 100_000, spent: 50_000, status: "within" as const }]
            : month === "2026-12"
              ? Array.from({ length: 31 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, limit: 100_000, spent: 50_000, status: "within" as const }))
              : month === "2027-01"
                ? [{ date: "2027-01-01", limit: 100_000, spent: 0, status: "today" as const }]
                : [];
        const calendar = jest.fn(async (month: string) => calendarFixture({ month, today: "2027-01-01", streak: 32, days: of(month) }));
        const api = fakeApi({ today: jest.fn(async () => todayFixture({ date: "2027-01-01", streak: 32 })), calendar });
        await renderWith(<Today onOpenActivity={noop} />, api);
        await openCalendar();
        expect(await screen.findByText("Ноябрь 2026 – январь 2027")).toBeTruthy();
        expect(await screen.findByRole("button", { name: "15 декабря: в лимите" })).toBeTruthy();
        expect(StyleSheet.flatten(dot("2026-12-15")!.props.style).backgroundColor).toBe(tokens.color.calendar.within);
        expect(screen.getByRole("button", { name: "30 ноября: в лимите" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "1 января: сегодня" })).toBeTruthy();
        expect(screen.getAllByRole("button", { name: /^\d+ (ноября|декабря|января):/ })).toHaveLength(33);
        for (const m of ["2026-11", "2026-12", "2027-01"]) expect(api.calendar).toHaveBeenCalledWith(m);
      });

      it("«›» says where it leads: to the next month, or back to the five weeks", async () => {
        await open();
        await screen.findByRole("button", { name: "25 ноября: в лимите" });
        await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
        await fireEvent.press(screen.getByRole("button", { name: "Предыдущий месяц" }));
        expect(await screen.findByText("Октябрь 2026")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Последние пять недель" })).toBeNull();
        await fireEvent.press(screen.getByRole("button", { name: "Следующий месяц" }));
        expect(await screen.findByText("Ноябрь 2026")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Следующий месяц" })).toBeNull();
        expect(screen.getByRole("button", { name: "Последние пять недель" })).toBeTruthy();
      });

      it("keeps the title of the months on one line between the arrows", async () => {
        await open();
        const title = await screen.findByText("Ноябрь – декабрь 2026");
        expect(title.props.numberOfLines).toBe(1);
        expect(title.props.adjustsFontSizeToFit).toBe(true);
      });

      it("offers a retry when the middle of three months does not load, and asks for it again", async () => {
        const good = jest.fn(async (month: string) => calendarFixture({ month, today: "2027-01-01", days: month === "2026-12" ? [{ date: "2026-12-15", limit: 100_000, spent: 50_000, status: "within" as const }] : [] }));
        const calendar = jest.fn(async (month: string) => {
          if (month === "2026-12") throw new NetworkError();
          return good(month);
        });
        await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ date: "2027-01-01" })), calendar }));
        await openCalendar();
        expect(await screen.findByText("Не получилось загрузить месяц.", {}, { timeout: 4000 })).toBeTruthy();
        calendar.mockImplementation(good);
        await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
        expect(await screen.findByRole("button", { name: "15 декабря: в лимите" })).toBeTruthy();
      });

      it("offers a retry when one of the two months does not load, and asks for it again", async () => {
        const good = december();
        const calendar = jest.fn(async (month: string) => {
          if (month === "2026-11") throw new NetworkError();
          return good(month);
        });
        await open(calendar);
        expect(await screen.findByText("Не получилось загрузить месяц.", {}, { timeout: 4000 })).toBeTruthy();
        calendar.mockImplementation(good);
        await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
        expect(await screen.findByRole("button", { name: "25 ноября: в лимите" })).toBeTruthy();
      });
    });

    it("offers a retry when the month does not load", async () => {
      const calendar = jest.fn(async (): Promise<ReturnType<typeof calendarFixture>> => {
        throw new NetworkError();
      });
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ streak: 2 })), calendar });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openCalendar();
      expect(await screen.findByText("Не получилось загрузить месяц.", {}, { timeout: 4000 })).toBeTruthy();
      calendar.mockImplementation(november().calendar as never);
      await fireEvent.press(screen.getByRole("button", { name: "Повторить" }));
      expect(await screen.findByRole("button", { name: /^1 ноября/ })).toBeTruthy();
    });
  });

  it("makes every button at least the minimum touch size", async () => {
    const questions = [
      { id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" },
      { id: "usdc_match:12:34", kind: "usdc_match" as const, text: "Это вывод с Binance?" },
      { id: "income_date:5", kind: "income_date" as const, text: "Когда ожидается следующий доход?" },
      { id: "recipient_label:0123456789abcdef", kind: "recipient_label" as const, text: "Кто это: Иван?" },
    ];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    expect(await screen.findByRole("button", { name: "Вопросы: 4" })).toBeTruthy();
    for (const b of screen.getAllByRole("button")) {
      expect(StyleSheet.flatten(b.props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    }
    await openQuestions();
    await list().findByText("Пришло на Binance?");
    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBeGreaterThan(3);
    for (const b of buttons) {
      expect(StyleSheet.flatten(b.props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    }
  });
});

describe("Today, «До дохода»: the reserve and the pace in one tab (А24, ЯМ1, Н1б)", () => {
  // The fixture's runway: the income on 7 November, 13 280 ₴ left at the limit.
  const pace = { avgDaily: 460_000, runOutOn: "2026-11-04", incomeOn: "2026-11-07", hint: { daily: 380_000, lastsUntil: "2026-11-05", untilIncome: 260_000 } };
  const line = "В таком темпе хватит до 4 ноя.";
  /** What the figure's line says aloud on the fixture's day. */
  const FIGURE = "До дохода 18 дней. К доходу 7 ноя останется 13\u00A0280\u00A0₴.";
  const OPENS = "Открывает темп трат";
  const settle = () =>
    act(async () => {
      await new Promise<void>((r) => setTimeout(r, 0));
    });
  const fastDay = (over: Parameters<typeof todayFixture>[0] = {}) =>
    todayFixture({ state: { ...todayFixture().state, dailyLimit: 230_000, leftToday: -82_000, level: 0 }, pace, upcoming: [], ...over });
  /** A hard day with some of today's limit still left. */
  const hardWithin = (over: Parameters<typeof todayFixture>[0] = {}) =>
    fastDay({ state: { ...todayFixture().state, dailyLimit: 230_000, leftToday: 100_000, level: 0.43 }, ...over });

  describe("a hard day", () => {
    it("one tab: what is left at the limit as the figure, the sand pace line under it; the limit's line is not repeated", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin()) }));
      const first = await screen.findByText(line);
      expect(StyleSheet.flatten(first.props.style).color).toBe(tokens.color.limit.low);
      expect(screen.getByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
      // The figure is calm: the reserve at the limit, with the income's day in its caption.
      expect(StyleSheet.flatten(screen.getByText("13\u00A0280\u00A0₴").props.style).color).toBe(tokens.color.fg.default);
      expect(screen.getByText("останется к доходу, 7 ноя")).toBeTruthy();
      expect(screen.queryByText("18 дней")).toBeNull();
      // «Если держаться лимита — к доходу останется ₴X.» left the screen: the figure above and «Темп трат» say it.
      expect(screen.queryByText(/Если держаться лимита/i)).toBeNull();
      expect(screen.queryByText(/[Зз]апас/)).toBeNull();
      expect(screen.queryByText(/— доход/)).toBeNull();
      expect(screen.queryByText(/к доходу останется/)).toBeNull();
      // The chart stays in the same tab, with nothing written under it.
      expect(screen.getByTestId("runway-chart")).toBeTruthy();
      expect(screen.queryByText("7 ноя · доход")).toBeNull();
    });

    it("the tab stands under the limit, the figure above the pace line", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin()) }));
      await screen.findByText(line);
      const texts = screen.getAllByText(/./).map((t) => t.props.children);
      const at = (t: string) => texts.findIndex((c) => c === t);
      expect(at("Сегодня можно")).toBeLessThan(at("До дохода"));
      expect(at("До дохода")).toBeLessThan(at("останется к доходу, 7 ноя"));
      expect(at("останется к доходу, 7 ноя")).toBeLessThan(at(line));
    });

    it("the pace line opens «Темп трат» with the two sentences; «Закрыть» closes it", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin()) }));
      await fireEvent.press(await screen.findByText(line));
      expect(await screen.findByText("Темп трат")).toBeTruthy();
      expect(screen.getByText("Последние 7 дней уходило около 4\u00A0600\u00A0₴ в день. В таком темпе хватит до 4 ноя, а доход — 7 ноя.")).toBeTruthy();
      // What holding the limit gives is said here, so the screen does not repeat it.
      expect(screen.getByText("Если держаться лимита 2\u00A0300\u00A0₴ в день, к доходу останется 13\u00A0280\u00A0₴.")).toBeTruthy();
      expect(screen.getByText("Лимит от этого не меняется.")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByText("Темп трат")).toBeNull());
    });

    it("on the day the shortage came on «Темп трат» names the limit the runway is drawn for: tomorrow's new one, not the morning's (А23)", async () => {
      // The day still runs on the morning's 1 000 ₴; the reserve is counted at the new 450 ₴ that starts tomorrow.
      const state = { ...bridgeState(), dailyLimit: 100_000, leftToday: 60_000, level: 0.6, shortageStart: { nextLimit: 45_000 } };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin({ state })) }));
      await fireEvent.press(await screen.findByText(line));
      expect(await screen.findByText("Темп трат")).toBeTruthy();
      expect(screen.getByText("Если держаться лимита 450\u00A0₴ в день, к доходу останется 13\u00A0280\u00A0₴.")).toBeTruthy();
      expect(screen.queryByText(/(?<!\d ?)1 000 ₴ в день/)).toBeNull();
    });

    it("the pace line tells assistive tech what it says and what it opens; the figure's line carries the days", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin()) }));
      const button = await screen.findByRole("button", { name: line });
      expect(button.props.accessibilityHint).toBe(OPENS);
      expect(StyleSheet.flatten(button.props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
      expect(screen.getByLabelText(FIGURE)).toBeTruthy();
    });

    it("a 0 ₴ day under the limit card says only «завтра снова»", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => fastDay()) }));
      await screen.findByText(line);
      expect(screen.getByText("завтра снова 2\u00A0300\u00A0₴")).toBeTruthy();
      expect(screen.queryByText(/потрачено/)).toBeNull();
    });

    it("money that lasts only today is said in one sentence, and the sheet says the same", async () => {
      const todayOnly = { ...pace, runOutOn: "2026-11-02", hint: undefined };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin({ pace: todayOnly })) }));
      expect(await screen.findByText("В таком темпе хватит до конца дня.")).toBeTruthy();
      await fireEvent.press(screen.getByText("В таком темпе хватит до конца дня."));
      expect(await screen.findByText(/хватит до конца дня, а доход — 7 ноя\.$/)).toBeTruthy();
    });

    it("money that ends even at the limit: what is missing in sand, then the pace; no «останется»", async () => {
      const runway = { ...todayFixture().runway!, reserve: -240_000, zeroOn: "2026-11-06" };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => hardWithin({ runway })) }));
      expect(await screen.findByText(line)).toBeTruthy();
      expect(screen.queryByText(/останется/)).toBeNull();
      expect(screen.getByText("До дохода")).toBeTruthy();
      expect(StyleSheet.flatten(screen.getByText("2\u00A0400\u00A0₴").props.style).color).toBe(tokens.color.limit.low);
      expect(screen.getByText("не хватит к доходу, 7 ноя")).toBeTruthy();
      await fireEvent.press(screen.getByText(line));
      expect(await screen.findByText("Темп трат")).toBeTruthy();
      expect(screen.queryByText(/останется/)).toBeNull();
    });

    it("is not said twice: the note that the minus went over the bridge plan leaves the pace out, whatever its words", async () => {
      // The server's words since ЯВ19, and an older server's.
      for (const text of [
        "Минус на картах больше, чем в плане до дохода, на 100\u00A0₴. В таком темпе хватит до 20 ноя.",
        "Минус на картах больше, чем в плане до дохода, на 100\u00A0₴.",
        "Минус вышел за план моста на 100\u00A0₴. При текущем темпе деньги закончатся 20.11.",
        "Минус вышел за план моста на 100\u00A0₴. Свободных денег уже нет.",
      ]) {
        const overPlan = { id: "bridge_over_plan:1", text };
        const { unmount } = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => fastDay({ badCases: [overPlan] })) }));
        expect(await screen.findByText(overPlan.text)).toBeTruthy();
        expect(screen.queryByText(line)).toBeNull();
        expect(screen.queryByRole("button", { name: /До дохода/ })).toBeNull();
        await unmount();
      }
    });

    it("another note does not hide the pace", async () => {
      const other = { id: "other:1", text: "При текущем темпе — просто слова в другой заметке." };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => fastDay({ badCases: [other] })) }));
      expect(await screen.findByText(line)).toBeTruthy();
    });

    it("a loan's run-out words are not on this screen, so the pace stays", async () => {
      // The server's words since ЯВ19, and an older server's.
      for (const text of ["Займ 5\u00A0000\u00A0₴ от 1 ноя. В таком темпе хватит до 20 ноя.", "Займ 5\u00A0000\u00A0₴ от 01.11. При текущем темпе деньги закончатся 20.11."]) {
        const bankLoan = { id: "loan:1", text, repayLoan: { id: 1, remaining: 500_000 } };
        const { unmount } = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => fastDay({ badCases: [bankLoan] })) }));
        expect(await screen.findByText(line)).toBeTruthy();
        expect(screen.queryByText(/Займ|При текущем темпе|хватит до 20/)).toBeNull();
        await unmount();
      }
    });
  });

  describe("a calm day", () => {
    it("one answer: what is left by the income at the limit, with the income's day; nothing opens from it", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      const answer = await screen.findByText("13\u00A0280\u00A0₴");
      expect(StyleSheet.flatten(answer.props.style).color).toBe(tokens.color.fg.default);
      const caption = screen.getByText("останется к доходу, 7 ноя");
      expect(StyleSheet.flatten(caption.props.style).color).toBe(tokens.color.fg.muted);
      // Figure and caption stand on one line.
      expect(StyleSheet.flatten(screen.getByTestId("panel-figure").props.style).flexDirection).toBe("row");
      expect(screen.getByText("До дохода")).toBeTruthy();
      expect(screen.queryByText(/В таком темпе/)).toBeNull();
      // The lines the figure replaced (Н1б).
      expect(screen.queryByText(/если держаться лимита|запас/i)).toBeNull();
      expect(screen.queryByText("18 дней")).toBeNull();
      expect(screen.queryByRole("button", { name: /До дохода|В таком темпе/ })).toBeNull();
      await fireEvent.press(answer);
      await fireEvent.press(caption);
      await settle();
      expect(screen.queryByText("Темп трат")).toBeNull();
    });

    it("an older server sends no pace: the calm tab", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => fastDay({ pace: undefined })) }));
      expect(await screen.findByText("останется к доходу, 7 ноя")).toBeTruthy();
      expect(screen.getByText("13\u00A0280\u00A0₴")).toBeTruthy();
      expect(screen.queryByText(/В таком темпе/)).toBeNull();
    });

    it("money that ends even at the limit: what is missing, in sand, with «не хватит к доходу»; nothing else is sand and nothing is red", async () => {
      const runway = { ...todayFixture().runway!, reserve: -240_000, zeroOn: "2026-11-06" };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway })) }));
      // The amount itself, with no minus: the caption says what it is.
      const missing = await screen.findByText("2\u00A0400\u00A0₴");
      expect(StyleSheet.flatten(missing.props.style).color).toBe(tokens.color.limit.low);
      const caption = screen.getByText("не хватит к доходу, 7 ноя");
      expect(StyleSheet.flatten(caption.props.style).color).toBe(tokens.color.fg.muted);
      expect(screen.getByText("До дохода")).toBeTruthy();
      expect(screen.queryByText(/[Зз]апас|останется/)).toBeNull();
      expect(screen.queryByText(/−/)).toBeNull();
      expect(screen.getByLabelText("До дохода 18 дней. К доходу 7 ноя не хватит 2\u00A0400\u00A0₴.")).toBeTruthy();
      const { limit, status } = tokens.color;
      for (const t of screen.getAllByText(/./)) {
        const ink = StyleSheet.flatten(t.props.style)?.color;
        expect([limit.over, status.danger]).not.toContain(ink);
        // Sand is the figure and its own «₴» after it, nothing more.
        if (ink === limit.low) expect([["\u00A0", "₴"], missing.props.children]).toContainEqual(t.props.children);
      }
    });

    it("nothing left and nothing missing: «0 ₴» in the calm colour, with the income's day", async () => {
      const runway = { ...todayFixture().runway!, reserve: 0 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway })) }));
      expect(await screen.findByText("останется к доходу, 7 ноя")).toBeTruthy();
      expect(StyleSheet.flatten(within(screen.getByTestId("panel-figure")).getByText("0\u00A0₴").props.style).color).toBe(tokens.color.fg.default);
      expect(screen.queryByText("не хватит к доходу, 7 ноя")).toBeNull();
    });

    it("a few kopecks under zero is not a shortage of nothing: the figure follows the money's own rounding", async () => {
      const short = () => screen.queryByText("не хватит к доходу, 7 ноя") !== null;
      const ink = (figure: string) => StyleSheet.flatten(within(screen.getByTestId("panel-figure")).getByText(figure).props.style).color;
      // −30 kopecks is «0 ₴» to the formatter, with no minus: calm, with the income's day.
      const under = { ...todayFixture().runway!, reserve: -30 };
      const first = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway: under })) }));
      expect(await screen.findByText("останется к доходу, 7 ноя")).toBeTruthy();
      expect(short()).toBe(false);
      expect(ink("0\u00A0₴")).toBe(tokens.color.fg.default);
      expect(screen.getByLabelText("До дохода 18 дней. К доходу 7 ноя останется 0\u00A0₴.")).toBeTruthy();
      expect(screen.queryByLabelText(/не хват/)).toBeNull();
      await first.unmount();
      // −49 is the last of that band; −50 is «−1 ₴» to the formatter, and so a shortage of 1 ₴.
      for (const [reserve, missing] of [[-49, null], [-50, "1\u00A0₴"], [-149, "1\u00A0₴"], [-150, "2\u00A0₴"]] as const) {
        const runway = { ...todayFixture().runway!, reserve };
        const { unmount } = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway })) }));
        await screen.findByTestId("panel-figure");
        expect(short()).toBe(missing !== null);
        if (missing === null) {
          expect(ink("0\u00A0₴")).toBe(tokens.color.fg.default);
        } else {
          expect(ink(missing)).toBe(tokens.color.limit.low);
          expect(screen.getByLabelText(`До дохода 18 дней. К доходу 7 ноя не хватит ${missing}.`)).toBeTruthy();
        }
        // Never a sand or a spoken shortage of 0 ₴.
        expect(screen.queryByLabelText(/не хватит 0 ₴/)).toBeNull();
        await unmount();
      }
    });

    it("with no limit to hold, the figure is still the server's reserve", async () => {
      const state = { ...todayFixture().state, dailyLimit: 0, leftToday: 0, level: 0 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
      const reserve = await screen.findByText("13\u00A0280\u00A0₴");
      expect(StyleSheet.flatten(reserve.props.style).color).toBe(tokens.color.fg.default);
      expect(screen.getByText("останется к доходу, 7 ноя")).toBeTruthy();
      expect(screen.queryByText(/если держаться|запас/i)).toBeNull();
    });

    it("the figure's line is read as one piece", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      expect(await screen.findByLabelText(FIGURE)).toBeTruthy();
    });

    it("the days the limit is spread over are not written, and are said aloud in the right form (ЧЛ5, Н1б)", async () => {
      for (const [daysLeft, text] of [[1, "1 день"], [4, "4 дня"], [10, "10 дней"]] as const) {
        const state = { ...todayFixture().state, daysLeft };
        const { unmount } = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
        expect(await screen.findByLabelText(`До дохода ${text}. К доходу 7 ноя останется 13\u00A0280\u00A0₴.`)).toBeTruthy();
        expect(screen.queryByText(text)).toBeNull();
        await unmount();
      }
    });

    it("no count of days when the server names none: the label reads without it", async () => {
      const state = { ...todayFixture().state, daysLeft: 0 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
      expect(await screen.findByText("До дохода")).toBeTruthy();
      expect(screen.queryByText(/^\d+ (день|дня|дней)$/)).toBeNull();
      expect(screen.getByLabelText("До дохода. К доходу 7 ноя останется 13\u00A0280\u00A0₴.")).toBeTruthy();
    });

    it("the panel is not a card: no fill, no corner, no padding; the 26 of air stand above the tab row", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      const section = StyleSheet.flatten((await screen.findByTestId("until-income")).props.style);
      expect(section.backgroundColor).toBeUndefined();
      expect(section.borderRadius).toBeUndefined();
      expect(section.paddingHorizontal).toBeUndefined();
      // The panel follows its tab row at the screen's own gap.
      expect(section.marginTop).toBeUndefined();
      // The screen puts 12 between its rows; the tab row adds the rest.
      expect(StyleSheet.flatten(screen.getByTestId("today-tabs").props.style).marginTop).toBe(26 - tokens.space.md);
    });

    describe("with no income date (ЯВ20б, the owner's Б1)", () => {
      const LINE = "Добавьте, когда обычно приходит доход, — появится, сколько останется к доходу.";
      /** An income «Без расписания»: the server knows no date for it. */
      const undated = (over: Record<string, unknown> = {}) => ({
        id: 3,
        source: null,
        amount: 4_000_000,
        currency: "UAH",
        window_start_day: 1,
        window_end_day: 1,
        name: "Основная работа",
        schedule: "none" as const,
        second_day: null,
        pays_fop_tax: false,
        crypto: false,
        account: null,
        ...over,
      });
      const noDate = () => todayFixture({ runway: { ...todayFixture().runway!, incomeOn: null } });

      it("the tab stays, and the line takes the place of the head and the chart: no «на 30 дней», no figure, no chart", async () => {
        await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => noDate()) }));
        expect(await screen.findByRole("button", { name: LINE })).toBeTruthy();
        expect(screen.getByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
        expect(screen.queryByText(/30 дней/, HIDDEN)).toBeNull();
        expect(screen.queryByText("13\u00A0280\u00A0₴", HIDDEN)).toBeNull();
        expect(screen.queryByTestId("panel-figure")).toBeNull();
        expect(screen.queryByTestId("runway-chart", HIDDEN)).toBeNull();
        expect(screen.queryByText(/к доходу,|не хват/)).toBeNull();
        // The day's limit in the arc is as it was.
        expect(screen.getByText("720\u00A0₴")).toBeTruthy();
      });

      it("with no income at all, the line opens the form «Новый доход»", async () => {
        const api = fakeApi({ today: jest.fn(async () => noDate()), expectedIncomes: jest.fn(async () => []) });
        await renderWith(<Today onOpenActivity={noop} />, api);
        await fireEvent.press(await screen.findByRole("button", { name: LINE }));
        expect(await screen.findByText("Новый доход")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Сохранить доход" })).toBeTruthy();
      });

      it("the line opens the form of the income with no schedule; once it is saved with a date, the usual figure and chart come back", async () => {
        let dated = false;
        const today = jest.fn(async () => (dated ? todayFixture() : noDate()));
        const patchExpectedIncome = jest.fn(async () => {
          dated = true;
        });
        const api = fakeApi({ today, patchExpectedIncome, expectedIncomes: jest.fn(async () => [undated()]) });
        await renderWith(<Today onOpenActivity={noop} />, api);
        await fireEvent.press(await screen.findByRole("button", { name: LINE }));
        // The same form as in «План», named after the income, with «Без расписания» chosen.
        expect(await screen.findByText("Основная работа")).toBeTruthy();
        expect(screen.getByRole("radio", { name: "Без расписания", selected: true })).toBeTruthy();
        await fireEvent.press(screen.getByRole("radio", { name: "Раз в месяц" }));
        await fireEvent.changeText(screen.getByLabelText("С какого числа"), "5");
        await fireEvent.changeText(screen.getByLabelText("По какое число"), "7");
        await fireEvent.press(screen.getByRole("button", { name: "Сохранить доход" }));
        await waitFor(() =>
          expect(patchExpectedIncome).toHaveBeenCalledWith(3, expect.objectContaining({ schedule: "monthly", window_start_day: 5, window_end_day: 7 })),
        );
        expect(await screen.findByText("останется к доходу, 7 ноя")).toBeTruthy();
        expect(screen.getByTestId("runway-chart")).toBeTruthy();
        expect(screen.queryByText(LINE)).toBeNull();
        await waitFor(() => expect(screen.queryByRole("button", { name: "Сохранить доход" })).toBeNull());
      });

      it("of several incomes with no date, the first one with no schedule is opened", async () => {
        const incomes = [undated({ id: 1, name: "Подработка", schedule: "monthly", window_start_day: 10, window_end_day: 12 }), undated({ id: 2, name: "Фриланс" }), undated({ id: 4, name: "Аренда" })];
        await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => noDate()), expectedIncomes: jest.fn(async () => incomes) }));
        await fireEvent.press(await screen.findByRole("button", { name: LINE }));
        expect(await screen.findByText("Фриланс")).toBeTruthy();
        expect(screen.queryByText("Подработка")).toBeNull();
        expect(screen.queryByText("Аренда")).toBeNull();
      });

      it("with an income date the line is not there", async () => {
        await renderWith(<Today onOpenActivity={noop} />, fakeApi());
        expect(await screen.findByText("останется к доходу, 7 ноя")).toBeTruthy();
        expect(screen.queryByText(LINE)).toBeNull();
      });
    });
  });

});

describe("Today, questions", () => {
  it("a question that leads to Activity closes the sheet first", async () => {
    const onOpenActivity = jest.fn();
    const questions = [{ id: "usdc_arrived", kind: "usdc_arrived" as const, text: "Посмотреть операцию" }];
    await renderWith(<Today onOpenActivity={onOpenActivity} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    await openQuestions();
    await fireEvent.press(await list().findByText("Посмотреть операцию"));
    expect(onOpenActivity).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
  });

  it("closing the recipient sheet returns to the question list", async () => {
    const questions = [{ id: "recipient_label:0123456789abcdef", kind: "recipient_label" as const, text: "Кто это: Иван?" }];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    await openQuestions();
    await fireEvent.press(await list().findByText("Кто это: Иван?"));
    expect(await list().findByText("Что это за перевод?")).toBeTruthy();
    const closes = list().getAllByRole("button", { name: "Закрыть" });
    await fireEvent.press(closes[closes.length - 1]!);
    await waitFor(() => expect(screen.queryByText("Что это за перевод?")).toBeNull());
    expect(list().getByText("Кто это: Иван?")).toBeTruthy();
  });

  const USDC_ARRIVED = { id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?", expectedAmount: 270_000 };

  it("a USDC arrival of the expected amount is confirmed with one tap, without an amount, and the card goes away", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [USDC_ARRIVED] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    expect(await list().findByText("Пришло на Binance?")).toBeTruthy();
    expect(screen.queryByText("Да, пришло")).toBeNull();
    await fireEvent.press(list().getByRole("button", { name: "Да, 2\u00A0700\u00A0$" }));
    await waitFor(() => expect(api.confirmIncome).toHaveBeenCalledTimes(1));
    expect(api.confirmIncome.mock.calls[0]).toEqual([12]);
    await waitFor(() => expect(screen.queryByText("Пришло на Binance?")).toBeNull());
  });

  it("«Пришло другое» asks how much came, sends that amount in cents, and the card goes away", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [USDC_ARRIVED] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Пришло другое" }));
    expect(await list().findByText("Сколько пришло на Binance?")).toBeTruthy();
    expect(list().getByText("Ожидали 2\u00A0700\u00A0$. Если пришло другое — поправьте.")).toBeTruthy();
    const field = screen.getByLabelText("Пришло, $");
    expect(field.props.value).toBe("2700");
    await fireEvent.changeText(field, "2600");
    await fireEvent.press(list().getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(api.confirmIncome).toHaveBeenCalledWith(12, 260_000));
    await waitFor(() => expect(screen.queryByText("Сколько пришло на Binance?")).toBeNull());
    await waitFor(() => expect(screen.queryByText("Пришло на Binance?")).toBeNull());
  });

  it("«Пришло другое» refuses a bad amount with a calm word and sends nothing", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [USDC_ARRIVED] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Пришло другое" }));
    await fireEvent.changeText(await screen.findByLabelText("Пришло, $"), "abc");
    await fireEvent.press(list().getByRole("button", { name: "Сохранить" }));
    expect(await list().findByText("Проверьте сумму.")).toBeTruthy();
    expect(api.confirmIncome).not.toHaveBeenCalled();
    expect(list().getByText("Пришло на Binance?")).toBeTruthy();
  });

  it("with an older server that sends no expected amount, «Да, пришло» alone confirms as before", async () => {
    const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    expect(screen.queryByRole("button", { name: "Пришло другое" })).toBeNull();
    await fireEvent.press(await list().findByText("Да, пришло"));
    await waitFor(() => expect(api.confirmIncome).toHaveBeenCalledTimes(1));
    expect(api.confirmIncome.mock.calls[0]).toEqual([12]);
    await waitFor(() => expect(screen.queryByText("Пришло на Binance?")).toBeNull());
  });

  it("an income date is set with one tap on a quick choice", async () => {
    const questions = [{ id: "income_date:5", kind: "income_date" as const, text: "Когда ожидается следующий доход?" }];
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByText("Через неделю"));
    await waitFor(() => expect(api.setIncomeDate).toHaveBeenCalledWith(5, "2026-11-09"));
    await waitFor(() => expect(screen.queryByText("Когда ожидается следующий доход?")).toBeNull());
  });

  const USDC_MATCH = { id: "usdc_match:12:34", kind: "usdc_match" as const, text: "Пришло 120\u00A0000\u00A0₴ (05.11). Это вывод с Binance?" };

  it("a credit from Binance is matched with one tap against the event and the row, and the card goes away", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [USDC_MATCH] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Да, вывод с Binance" }));
    await waitFor(() => expect(api.matchUsdc).toHaveBeenCalledWith(12, 34));
    expect(api.dismissUsdcMatch).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(USDC_MATCH.text)).toBeNull());
  });

  it("answering no marks the row, not the balance", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [USDC_MATCH] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Нет" }));
    await waitFor(() => expect(api.dismissUsdcMatch).toHaveBeenCalledWith(34));
    expect(api.matchUsdc).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(USDC_MATCH.text)).toBeNull());
  });

  it("refreshes Today after a match and brings the card back if the match fails", async () => {
    const today = jest.fn(async () => todayFixture({ questions: [USDC_MATCH] }));
    const ok = fakeApi({ today });
    const first = await renderWith(<Today onOpenActivity={noop} />, ok);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Да, вывод с Binance" }));
    await waitFor(() => expect(today).toHaveBeenCalledTimes(2));
    await first.unmount();

    const failing = fakeApi({
      today: jest.fn(async () => todayFixture({ questions: [USDC_MATCH] })),
      matchUsdc: jest.fn(async () => {
        throw new NetworkError();
      }),
    });
    await renderWith(<Today onOpenActivity={noop} />, failing);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Да, вывод с Binance" }));
    await waitFor(() => expect(failing.matchUsdc).toHaveBeenCalled());
    expect(await list().findByText(USDC_MATCH.text)).toBeTruthy();
  });

  const PAYMENT_PAID = {
    id: "payment_paid:7:91",
    kind: "payment_paid" as const,
    text: "Это оплата «Аренда» 17\u00A0000\u00A0₴?",
    detail: "Іван П. · 01.11 · срок платежа 02.11",
  };

  it("asks whether an operation paid a planned payment, with the operation under it and two answers", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    expect(await list().findByText("Это оплата «Аренда» 17\u00A0000\u00A0₴?")).toBeTruthy();
    expect(list().getByText("Іван П. · 01.11 · срок платежа 02.11")).toBeTruthy();
    expect(list().getByRole("button", { name: "Да" })).toBeTruthy();
    expect(list().getByRole("button", { name: "Нет" })).toBeTruthy();
  });

  it("«Да» links the operation to the payment the way «Оплачено» does, and the card goes away", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Да" }));
    await waitFor(() => expect(api.payWith).toHaveBeenCalledWith(7, [91]));
    expect(api.dismissPaymentMatch).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(PAYMENT_PAID.text)).toBeNull());
  });

  it("«Нет» tells the server this operation did not pay it, and the card goes away", async () => {
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Нет" }));
    await waitFor(() => expect(api.dismissPaymentMatch).toHaveBeenCalledWith(7, 91));
    expect(api.payWith).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(PAYMENT_PAID.text)).toBeNull());
  });

  it("an answer taps the phone lightly once it is saved, each answer of its own (Н6)", async () => {
    const impact = Haptics.impactAsync as jest.Mock;
    impact.mockClear();
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID] })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    // Loading the screen taps nothing.
    expect(impact).not.toHaveBeenCalled();
    await fireEvent.press(await list().findByRole("button", { name: "Нет" }));
    await waitFor(() => expect(api.dismissPaymentMatch).toHaveBeenCalledWith(7, 91));
    await waitFor(() => expect(impact).toHaveBeenCalledTimes(1));
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
  });

  it("an answer that was not saved taps nothing (Н6)", async () => {
    const impact = Haptics.impactAsync as jest.Mock;
    impact.mockClear();
    const payWith = jest.fn().mockRejectedValueOnce(new Error("offline"));
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID] })), payWith });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Да" }));
    expect(await list().findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(impact).not.toHaveBeenCalled();
  });

  it("an answer that was not saved brings the card back with the line under the operation (ЯВ10)", async () => {
    const payWith = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID] })), payWith });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByRole("button", { name: "Да" }));
    expect(await list().findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(list().getByText(PAYMENT_PAID.text)).toBeTruthy();
    expect(list().getByText(PAYMENT_PAID.detail)).toBeTruthy();
  });

  it("a payment question without both ids is the plain card that opens the operations", async () => {
    const onOpenActivity = jest.fn();
    const questions = [{ ...PAYMENT_PAID, id: "payment_paid:7" }];
    await renderWith(<Today onOpenActivity={onOpenActivity} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    await openQuestions();
    await fireEvent.press(await list().findByText(PAYMENT_PAID.text));
    expect(onOpenActivity).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Да" })).toBeNull();
  });

  it("hides a date question with no income event, even from an older cached answer", async () => {
    const questions = [{ id: "income_date", kind: "income_date" as const, text: "Когда ожидается следующий доход?" }];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    await screen.findByText("Сегодня можно");
    expect(screen.queryByRole("button", { name: /^Вопросы: / })).toBeNull();
  });

  it("names the person from the subject field, and copes with an older answer without one", async () => {
    const questions = [
      { id: "recipient_label:aaaa", kind: "recipient_label" as const, text: "Иван: 3 перевода, 2\u00A0500\u00A0₴", subject: "Иван" },
      { id: "recipient_label:bbbb", kind: "recipient_label" as const, text: "Кто это: Ольга?" },
    ];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    await openQuestions();
    await fireEvent.press(await list().findByText("Иван: 3 перевода, 2\u00A0500\u00A0₴"));
    expect(await list().findByText("Иван · 5 переводов, 1\u00A0000\u00A0₴")).toBeTruthy();
    const closes = list().getAllByRole("button", { name: "Закрыть" });
    await fireEvent.press(closes[closes.length - 1]!);
    // The window closes with an animation and covers the questions until it is gone.
    await waitFor(() => expect(screen.queryByText("Что это за перевод?")).toBeNull());
    await fireEvent.press(await list().findByText("Кто это: Ольга?"));
    expect(await list().findByText("Ольга · 5 переводов, 1\u00A0000\u00A0₴")).toBeTruthy();
  });

  it("a recipient question opens the label sheet for that recipient, and the card goes away once answered", async () => {
    const questions = [{ id: "recipient_label:0123456789abcdef", kind: "recipient_label" as const, text: "Кто это: Иван?" }];
    const onOpenActivity = jest.fn();
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions })) });
    await renderWith(<Today onOpenActivity={onOpenActivity} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByText("Кто это: Иван?"));
    expect(await list().findByText("Что это за перевод?")).toBeTruthy();
    expect(await list().findByText("Иван · 5 переводов, 1\u00A0000\u00A0₴")).toBeTruthy();
    await fireEvent.press(list().getByRole("button", { name: "Ещё" }));
    await fireEvent.press(list().getByRole("button", { name: "Разовая помощь или подарок" }));
    await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith("0123456789abcdef", "one_off"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Вопросы: 1" })).toBeNull());
    expect(onOpenActivity).not.toHaveBeenCalled();
    // The last card answered: the list closes rather than stays open and empty (Я9).
    await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
  });

  it("the last one-tap answer closes the list (Я9)", async () => {
    const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    expect(await list().findByText("Вопросы")).toBeTruthy();
    await fireEvent.press(await list().findByText("Да, пришло"));
    await waitFor(() => expect(api.confirmIncome).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
    expect(screen.getByLabelText("Вопросов нет")).toBeTruthy();
  });

  it("closes the open list when a refresh brings no questions (Я9)", async () => {
    const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    const today = jest.fn(async () => todayFixture({ questions }));
    const client = makeClient();
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today }), client);
    await openQuestions();
    expect(await list().findByText("Пришло на Binance?")).toBeTruthy();
    today.mockImplementation(async () => todayFixture());
    await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
    await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
    expect(screen.getByLabelText("Вопросов нет")).toBeTruthy();
  });

  it("a list closed by a refresh does not reopen with the old recipient's label sheet (Я9)", async () => {
    const recipient = [{ id: "recipient_label:0123456789abcdef", kind: "recipient_label" as const, text: "Кто это: Иван?" }];
    const usdc = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    const today = jest.fn(async () => todayFixture({ questions: recipient }));
    const client = makeClient();
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today }), client);
    await openQuestions();
    await fireEvent.press(await list().findByText("Кто это: Иван?"));
    expect(await list().findByText("Что это за перевод?")).toBeTruthy();
    today.mockImplementation(async () => todayFixture());
    await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
    await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
    today.mockImplementation(async () => todayFixture({ questions: usdc }));
    await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
    await openQuestions();
    expect(await list().findByText("Пришло на Binance?")).toBeTruthy();
    expect(screen.queryByText("Что это за перевод?")).toBeNull();
  });

  it("brings the card back if the call fails", async () => {
    const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    const api = fakeApi({
      today: jest.fn(async () => todayFixture({ questions })),
      confirmIncome: jest.fn(async () => {
        throw new NetworkError();
      }),
    });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openQuestions();
    await fireEvent.press(await list().findByText("Да, пришло"));
    await waitFor(() => expect(api.confirmIncome).toHaveBeenCalled());
    expect(await list().findByText("Пришло на Binance?")).toBeTruthy();
  });
});

describe("Today, decision rows", () => {
  it("shows no row when nothing needs a decision", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(screen.queryByRole("button", { name: /^Вопросы: / })).toBeNull();
    expect(screen.queryByText(/план до дохода/i)).toBeNull();
  });

  it("shows the questions as cards of «Для вас» (СБ6) and keeps the plan out of the way until asked for", async () => {
    const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions, state: bridgeState() })) }));
    expect(await screen.findByRole("button", { name: "Вопросы: 1" })).toBeTruthy();
    expect(screen.getByText("Нужен план до дохода. Это пара минут: выберите сумму на день.")).toBeTruthy();
    expect(within(screen.getByTestId("for-you")).getByText("Пришло на Binance?")).toBeTruthy();
    expect(screen.queryByText("Вопросы")).toBeNull();
    expect(screen.queryByLabelText("Сумма в день")).toBeNull();
  });

  it("names the daily amount once a plan is confirmed", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state: bridgeState({ confirmed: true }) })) }));
    expect(await screen.findByRole("button", { name: "План до дохода: 450\u00A0₴ в день" })).toBeTruthy();
    expect(screen.getByText("450\u00A0₴ в день")).toBeTruthy();
  });

  it("keeps the other questions under a recipient's label sheet", async () => {
    const questions = [
      { id: "recipient_label:0123456789abcdef", kind: "recipient_label" as const, text: "Кто это: Иван?" },
      { id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" },
    ];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    await openQuestions();
    await fireEvent.press(await list().findByText("Кто это: Иван?"));
    expect(await screen.findByText("Что это за перевод?")).toBeTruthy();
    expect(list().getByText("Пришло на Binance?")).toBeTruthy();
  });
});

describe("Today, bridge", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const bridgeToday = (bridge: Partial<BridgeStateDto> = {}) => jest.fn(async () => todayFixture({ state: bridgeState(bridge) }));
  const tick = async (ms: number) => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  };

  it("shows the plan and a slider", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: bridgeToday() }));
    await openBridge();
    expect(await screen.findByText(/До дохода 18 дн/)).toBeTruthy();
    expect(screen.getByText("20\u00A0070\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText("Сумма в день")).toBeTruthy();
    expect(screen.getByText("Подтвердить план")).toBeTruthy();
  });

  describe("what is missing until the income", () => {
    const CAPTION = "Эту сумму можно закрыть из кредитного лимита.";

    it("is called that, not money from a credit card, and says the credit limit can cover it", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: bridgeToday() }));
      await openBridge();
      expect(await screen.findByText("Не хватит на план")).toBeTruthy();
      expect(screen.getByText(CAPTION)).toBeTruthy();
      expect(screen.queryByText(/кредитк/i)).toBeNull();
    });

    it("does not mention a credit limit when there is none", async () => {
      const fixture = todayFixture({ state: bridgeState({ shortfall: 2007000, maxDailyWithinCredit: 0 }) });
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => ({ ...fixture, accounts: { ...fixture.accounts, credit: 0 } })) }));
      await openBridge();
      expect(await screen.findByText("Не хватит на план")).toBeTruthy();
      expect(screen.queryByText(CAPTION)).toBeNull();
    });

    it("does not promise the credit limit covers it when it does not, and names one amount, not a second one (А22)", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: bridgeToday({ creditNeeded: 3791600, shortfall: 791600 }) }));
      await openBridge();
      expect(await screen.findByText("На план не хватит 37\u00A0916\u00A0₴. План можно подтвердить: лимит на день будет.")).toBeTruthy();
      expect(screen.queryByText(CAPTION)).toBeNull();
      expect(screen.queryByText(/(?<!\d ?)7 916 ₴/)).toBeNull();
      expect(screen.getByRole("button", { name: "Подтвердить план" }).props.accessibilityState.disabled).toBe(false);
    });
  });

  describe("when the money is short even with the credit limit (А22)", () => {
    /** No credit limit at all: everything missing is short. The money runs out on 17 November. */
    const shortToday = (bridge: Partial<BridgeStateDto> = {}, zeroOn = "2026-11-17", over: Partial<DailyStateDto> = {}) => {
      const fixture = todayFixture({ state: { ...bridgeState({ shortfall: 2007000, maxDailyWithinCredit: 0, ...bridge }), ...over } });
      return jest.fn(async () => ({
        ...fixture,
        accounts: { ...fixture.accounts, credit: 0 },
        runway: { ...fixture.runway!, zeroOn },
      }));
    };
    const NO_DATE = "На план не хватит 20\u00A0070\u00A0₴. План можно подтвердить: лимит на день будет.";
    const LINE = "На план не хватит 20\u00A0070\u00A0₴. План можно подтвердить: лимит на день будет, а недостающее понадобится к 17 ноября.";

    it("says so in sand, without a word about credit, and lets the plan be confirmed", async () => {
      const api = fakeApi({ today: shortToday() });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openBridge();
      const line = await screen.findByText(LINE);
      expect(StyleSheet.flatten(line.props.style).color).toBe(tokens.color.limit.low);
      expect(screen.queryByText(/кредит/i)).toBeNull();
      expect(screen.queryByText(/Попробуйте сумму поменьше/)).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Подтвердить план" }));
      await tick(0);
      expect(api.chooseBridge).toHaveBeenCalledWith(45000);
    });

    it("leaves the date out once the slider moves: the money's last day is drawn for the amount the day has", async () => {
      const api = fakeApi({
        today: shortToday(),
        previewBridge: jest.fn(async (d: number) => ({ dailyAmount: d, creditNeeded: 2997000, shortfall: 2997000 })),
      });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openBridge();
      await fireEvent(await screen.findByLabelText("Сумма в день"), "valueChange", 100000);
      await tick(310);
      expect(await screen.findByText("На план не хватит 29\u00A0970\u00A0₴. План можно подтвердить: лимит на день будет.")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Подтвердить план" }));
      await tick(0);
      expect(api.chooseBridge).toHaveBeenCalledWith(100000);
    });

    it("once confirmed, says only when the missing money is needed", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: shortToday({ confirmed: true }) }));
      await openBridge();
      expect(await screen.findByText(/План подтверждён/)).toBeTruthy();
      expect(StyleSheet.flatten(screen.getByText("Недостающее понадобится к 17 ноября.").props.style).color).toBe(tokens.color.limit.low);
      expect(screen.queryByText(LINE)).toBeNull();
    });

    it("names no date when the money runs out today: it is not ahead", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: shortToday({}, "2026-11-02") }));
      await openBridge();
      expect(await screen.findByText(NO_DATE)).toBeTruthy();
      expect(screen.queryByText(/понадобится к/)).toBeNull();
    });

    it("once confirmed, says nothing of a date that is not ahead", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: shortToday({ confirmed: true }, "2026-11-02") }));
      await openBridge();
      expect(await screen.findByText(/План подтверждён/)).toBeTruthy();
      expect(screen.queryByText(/понадобится/)).toBeNull();
    });

    it("names the date on the day the shortage came on: the runway is drawn for tomorrow's limit, not the morning one (А23)", async () => {
      const today = shortToday({}, "2026-11-17", { dailyLimit: 200000, leftToday: 60000, level: 0.3, shortageStart: { nextLimit: 45000 } });
      const api = fakeApi({
        today,
        previewBridge: jest.fn(async (d: number) => ({ dailyAmount: d, creditNeeded: 2997000, shortfall: 2997000 })),
      });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openBridge();
      expect(await screen.findByText(LINE)).toBeTruthy();
      // At the morning limit the date would be the one for 450 ₴ a day: it is left out.
      await fireEvent(await screen.findByLabelText("Сумма в день"), "valueChange", 200000);
      await tick(310);
      expect(await screen.findByText(NO_DATE.replace("20\u00A0070\u00A0₴", "29\u00A0970\u00A0₴"))).toBeTruthy();
      expect(screen.queryByText(/понадобится к/)).toBeNull();
    });

    it("with a confirmed plan and the slider moved, says only what is missing: the day already has a limit", async () => {
      const api = fakeApi({
        today: shortToday({ confirmed: true }),
        previewBridge: jest.fn(async (d: number) => ({ dailyAmount: d, creditNeeded: 2997000, shortfall: 2997000 })),
      });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openBridge();
      await fireEvent(await screen.findByLabelText("Сумма в день"), "valueChange", 100000);
      await tick(310);
      const line = await screen.findByText("На план не хватит 29\u00A0970\u00A0₴.");
      expect(StyleSheet.flatten(line.props.style).color).toBe(tokens.color.limit.low);
      expect(screen.queryByText(/План можно подтвердить/)).toBeNull();
      expect(screen.getByText("Подтвердить 1\u00A0000\u00A0₴ в день")).toBeTruthy();
    });

    it("a failed confirm's line goes away once the slider moves", async () => {
      const chooseBridge = jest.fn(async () => {
        throw new ApiError(422);
      });
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: shortToday(), chooseBridge }));
      await openBridge();
      await fireEvent.press(await screen.findByRole("button", { name: "Подтвердить план" }));
      await tick(0);
      await screen.findByText(/пока не получилось/);
      await fireEvent(screen.getByLabelText("Сумма в день"), "valueChange", 50000);
      await tick(0);
      expect(screen.queryByText(/пока не получилось/)).toBeNull();
    });

    it("an older server that refuses such a plan gets a calm line, and the plan stays unconfirmed", async () => {
      const chooseBridge = jest.fn(async () => {
        throw new ApiError(422);
      });
      const api = fakeApi({ today: shortToday(), chooseBridge });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await openBridge();
      await fireEvent.press(await screen.findByRole("button", { name: "Подтвердить план" }));
      await tick(0);
      const line = await screen.findByText("Подтвердить такой план пока не получилось. Лимит на сегодня остаётся прежним.");
      expect(StyleSheet.flatten(line.props.style).color).not.toBe(tokens.color.status.danger);
      expect(screen.getByLabelText("Сумма в день")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Подтвердить план" })).toBeTruthy();
      expect(screen.queryByText(/План подтверждён/)).toBeNull();
    });
  });

  it("a confirm that fails for another reason says so too, not in silence", async () => {
    const chooseBridge = jest.fn(async () => {
      throw new NetworkError();
    });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: bridgeToday(), chooseBridge }));
    await openBridge();
    await fireEvent.press(await screen.findByRole("button", { name: "Подтвердить план" }));
    await tick(0);
    const line = await screen.findByText("Не удалось подтвердить план. Проверьте связь и попробуйте ещё раз.");
    expect(StyleSheet.flatten(line.props.style).color).not.toBe(tokens.color.status.danger);
    expect(screen.getByLabelText("Сумма в день")).toBeTruthy();
  });

  it("with no limit yet, asks to confirm the plan instead of saying the limit was used", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state: { ...bridgeState(), dailyLimit: 0, leftToday: 0 } })) }));
    await openBridge();
    expect(await screen.findByText("Лимит появится, когда вы подтвердите план.")).toBeTruthy();
    expect(screen.queryByText(/использован/)).toBeNull();
    expect(screen.queryByText(/на день$/)).toBeNull();
  });

  it("sends one preview 300 ms after the slider stops and shows the new credit needed", async () => {
    const api = fakeApi({
      today: bridgeToday(),
      previewBridge: jest.fn(async (d: number) => ({ dailyAmount: d, creditNeeded: 2800000, shortfall: 0 })),
    });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    const slider = await screen.findByLabelText("Сумма в день");
    await fireEvent(slider, "valueChange", 50000);
    await tick(200);
    await fireEvent(slider, "valueChange", 60000);
    await tick(299);
    expect(api.previewBridge).not.toHaveBeenCalled();
    await tick(2);
    expect(api.previewBridge).toHaveBeenCalledTimes(1);
    expect(api.previewBridge).toHaveBeenCalledWith(60000);
    expect(await screen.findByText("28\u00A0000\u00A0₴")).toBeTruthy();
  });

  it("with a shortfall after the slider moves, keeps one amount missing and the confirm button (А22)", async () => {
    const api = fakeApi({
      today: bridgeToday(),
      previewBridge: jest.fn(async (d: number) => ({ dailyAmount: d, creditNeeded: 3791600, shortfall: 791600 })),
    });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    await fireEvent(await screen.findByLabelText("Сумма в день"), "valueChange", 100000);
    await tick(310);
    expect(await screen.findByText("На план не хватит 37\u00A0916\u00A0₴. План можно подтвердить: лимит на день будет.")).toBeTruthy();
    expect(screen.getByText("37\u00A0916\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/(?<!\d ?)7 916 ₴/)).toBeNull();
    expect(screen.getByText("Подтвердить план")).toBeTruthy();
  });

  it("unmoved, the slider shows the server's exact amount and confirm sends it unrounded", async () => {
    const state = { ...bridgeState(), dailyLimit: 47300, leftToday: 47300 };
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ state })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    const slider = await screen.findByLabelText("Сумма в день");
    expect(slider.props.value).toBe(47300);
    expect(screen.getByText("473\u00A0₴ · 11\u00A0$")).toBeTruthy();
    expect(screen.getByText("20\u00A0070\u00A0₴")).toBeTruthy();
    await tick(400);
    expect(api.previewBridge).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Подтвердить план"));
    await tick(0);
    expect(api.chooseBridge).toHaveBeenCalledWith(47300);
  });

  it("on the day the shortage came on, opens on the new limit, not the morning one, and confirm sends it", async () => {
    const state = { ...bridgeState(), dailyLimit: 200000, leftToday: 60000, level: 0.3, shortageStart: { nextLimit: 45300 } };
    const api = fakeApi({ today: jest.fn(async () => todayFixture({ state })) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    const slider = await screen.findByLabelText("Сумма в день");
    expect(slider.props.value).toBe(45300);
    expect(screen.getByText("453\u00A0₴ · 11\u00A0$")).toBeTruthy();
    expect(screen.queryByText(/(?<!\d ?)2 000 ₴/)).toBeNull();
    expect(screen.getByText("20\u00A0070\u00A0₴")).toBeTruthy();
    await tick(400);
    expect(api.previewBridge).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Подтвердить план"));
    await tick(0);
    expect(api.chooseBridge).toHaveBeenCalledWith(45300);
  });

  it("a confirmed plan shows calm feedback and no button until the amount changes", async () => {
    const api = fakeApi({ today: bridgeToday({ confirmed: true }) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    expect(await screen.findByText(/План подтверждён/)).toBeTruthy();
    expect(screen.queryByText("Подтвердить план")).toBeNull();
    await fireEvent(screen.getByLabelText("Сумма в день"), "valueChange", 60000);
    await tick(310);
    await waitFor(() => expect(api.previewBridge).toHaveBeenCalledWith(60000));
    await tick(50);
    expect(screen.getByText("Подтвердить 600\u00A0₴ в день")).toBeTruthy();
  });

  it("a confirmed plan can be cancelled, after asking", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
    const api = fakeApi({ today: bridgeToday({ confirmed: true }) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    await fireEvent.press(await screen.findByRole("button", { name: "Отменить план" }));
    expect(api.cancelBridge).not.toHaveBeenCalled();
    await act(async () => pressAlert(alert, "Отменить план"));
    await tick(0);
    expect(api.cancelBridge).toHaveBeenCalled();
    alert.mockRestore();
  });

  it("an unconfirmed plan has nothing to cancel", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: bridgeToday() }));
    await openBridge();
    await screen.findByLabelText("Сумма в день");
    expect(screen.queryByRole("button", { name: "Отменить план" })).toBeNull();
  });

  it("a failed preview says so, offers retry and keeps confirm disabled", async () => {
    const previewBridge = jest.fn(async () => {
      throw new NetworkError();
    });
    const api = fakeApi({ today: bridgeToday(), previewBridge });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    await fireEvent(await screen.findByLabelText("Сумма в день"), "valueChange", 60000);
    await tick(310);
    expect(await screen.findByText("Не удалось пересчитать")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Подтвердить план" }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByText("Повторить"));
    await tick(50);
    expect(previewBridge).toHaveBeenCalledTimes(2);
  });

  it("describes the slider value for assistive tech", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: bridgeToday() }));
    await openBridge();
    const slider = await screen.findByLabelText("Сумма в день");
    expect(slider.props.accessibilityValue).toEqual({ text: "450\u00A0₴ в день" });
  });

  it("confirms the chosen amount", async () => {
    const api = fakeApi({ today: bridgeToday() });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openBridge();
    await fireEvent(await screen.findByLabelText("Сумма в день"), "valueChange", 50000);
    await tick(310);
    await waitFor(() => expect(api.previewBridge).toHaveBeenCalledWith(50000));
    await tick(50);
    await fireEvent.press(screen.getByText("Подтвердить план"));
    await tick(0);
    expect(api.chooseBridge).toHaveBeenCalledWith(50000);
    await tick(0);
    expect(screen.queryByLabelText("Сумма в день")).toBeNull();
  });
});

describe("Today, accessibility and old data", () => {
  it("hides the metal from assistive tech and labels the amount as one phrase", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    let node = screen.getByTestId("limit-visual", HIDDEN).parent;
    while (node && node.props.accessibilityElementsHidden !== true) node = node.parent;
    expect(node).toBeTruthy();
    expect(screen.getByLabelText("Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день")).toBeTruthy();
  });

  it("announces a stale sync as an alert", async () => {
    const stale = todayFixture({ syncStale: true });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => stale) }));
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("marks figures from an earlier day instead of presenting them as today's", async () => {
    const client = makeClient();
    client.setQueryData(["today"], todayFixture({ date: "2026-11-01" }));
    const api = fakeApi({ today: jest.fn(() => new Promise<never>(() => undefined)) });
    const now = () => new Date("2026-11-02T10:00:00Z");
    await renderWith(<Today onOpenActivity={noop} now={now} />, api, client);
    expect(await screen.findByText("Показаны данные за 1 ноя, не за сегодня.")).toBeTruthy();
  });

  it("a failed first load offers a retry", async () => {
    const api = fakeApi({ today: jest.fn(async () => { throw new Error("offline"); }) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await screen.findByText(/Не получилось загрузить данные/);
    expect(screen.getByRole("button", { name: "Повторить" })).toBeTruthy();
  });

  it("shows no earlier-day note for today's data", async () => {
    const now = () => new Date("2026-11-02T10:00:00Z");
    await renderWith(<Today onOpenActivity={noop} now={now} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(screen.queryByText(/не за сегодня/)).toBeNull();
  });
});

describe("Today, loading and offline", () => {
  it("shows a skeleton on first load", async () => {
    const api = fakeApi({ today: jest.fn(() => new Promise(() => undefined)) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    expect(screen.getByTestId("today-skeleton")).toBeTruthy();
  });

  it("shows a calm retry card when the first load fails", async () => {
    const api = fakeApi({
      today: jest.fn(async () => {
        throw new NetworkError();
      }),
    });
    await renderWith(<Today onOpenActivity={noop} />, api);
    expect(await screen.findByText(/Не получилось загрузить данные/)).toBeTruthy();
    expect(screen.getByText("Повторить")).toBeTruthy();
  });

  it("offline with cached data keeps the last numbers and notes when they are from", async () => {
    const cached = todayFixture();
    const client = makeClient();
    client.setQueryData(["today"], cached, { updatedAt: new Date(2026, 10, 2, 8, 30).getTime() });
    const api = fakeApi({
      today: jest.fn(async () => {
        throw new NetworkError();
      }),
    });
    const now = () => new Date(2026, 10, 3, 12, 0);
    await renderWith(<Today onOpenActivity={noop} now={now} />, api, client);
    expect(await screen.findByText(/Нет связи/)).toBeTruthy();
    expect(screen.getByText(/Показаны данные от 2 ноя, 08:30\./)).toBeTruthy();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    expect(levelOf()).toBe("arc:ok:0.72");
  });

  it("a stale bank sync keeps the limit and shows when it last updated", async () => {
    const stale = todayFixture({ syncStale: true, syncedAt: new Date(2026, 10, 1, 21, 10).toISOString() });
    await renderWith(<Today onOpenActivity={noop} now={() => new Date(2026, 10, 3, 12, 0)} />, fakeApi({ today: jest.fn(async () => stale) }));
    expect(await screen.findByText(/Банк обновлялся 1 ноя, 21:10\. Показаны последние данные\./)).toBeTruthy();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    expect(levelOf()).toBe("arc:ok:0.72");
  });

  it("a stale sync with no sync yet says so", async () => {
    const stale = todayFixture({ syncStale: true, syncedAt: null });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => stale) }));
    expect(await screen.findByText(/Банк ещё не обновлялся/)).toBeTruthy();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
  });
});

describe("Today, the header and settings (ЯМ7, Н1а)", () => {
  const withState = (over: Partial<DailyStateDto>) => {
    const fixture = todayFixture();
    return fakeApi({ today: jest.fn(async () => ({ ...fixture, state: { ...fixture.state, ...over } })) });
  };
  it("opens settings from the profile button next to the bell and closes them", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(screen.queryByText("Сколько тратить в месяц")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Настройки" }));
    expect(await screen.findByText("Сколько тратить в месяц")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Выйти" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(screen.queryByText("Сколько тратить в месяц")).toBeNull());
  });

  it("puts the profile button beside the bell, in the bell's quiet round style", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    const bell = StyleSheet.flatten(screen.getByLabelText("Вопросов нет").props.style);
    const profile = StyleSheet.flatten(screen.getByRole("button", { name: "Настройки" }).props.style);
    expect(profile).toEqual(bell);
    expect(profile.borderRadius).toBe(tokens.radius.full);
    expect(profile.minWidth).toBe(tokens.touchMin);
  });

  it("keeps the profile button when there are questions to answer", async () => {
    const questions = [{ id: "usdc_arrived:12", kind: "usdc_arrived" as const, text: "Пришло на Binance?" }];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ questions })) }));
    expect(await screen.findByRole("button", { name: "Вопросы: 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
  });

  it("settings stay reachable when the data does not load", async () => {
    const api = fakeApi({ today: jest.fn(async () => { throw new NetworkError(); }) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await screen.findByText(/Не получилось загрузить данные/);
    await fireEvent.press(screen.getByRole("button", { name: "Настройки" }));
    expect(await screen.findByText("Сколько тратить в месяц")).toBeTruthy();
  });

  it("the header shows no date; the bell and the profile button stay, and the row is as tall as they are (Н1а)", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(screen.queryByText(/Понедельник|2 ноября/)).toBeNull();
    const bell = screen.getByLabelText("Вопросов нет");
    const profile = screen.getByRole("button", { name: "Настройки" });
    expect(StyleSheet.flatten(bell.props.style).minHeight).toBe(tokens.touchMin);
    expect(StyleSheet.flatten(profile.props.style).minHeight).toBe(tokens.touchMin);
    // The only thing written in the header's row is the wordmark, at its left (К3); the buttons stand at its right.
    let row = bell.parent;
    while (row && StyleSheet.flatten(row.props.style)?.justifyContent !== "space-between") row = row.parent;
    expect(row).toBeTruthy();
    expect(within(row!).queryAllByText(/./).map((t) => t.props.children)).toEqual(["hale"]);
  });

  it.each([
    ["an ordinary day", {}],
    ["nothing left", { dailyLimit: 95000, leftToday: -60100, level: 0 }],
    ["the day the shortage came on", { ...bridgeState(), level: 0, dailyLimit: 100000, leftToday: -1000000, shortageStart: { nextLimit: 45000 } }],
    ["no limit", { dailyLimit: 0, leftToday: 0, level: 0 }],
  ])("%s: the limit section has no line with a chevron and no word about the calendar (Н1а)", async (_name, state) => {
    await renderWith(<Today onOpenActivity={noop} />, withState(state));
    await screen.findByText("Сегодня можно");
    expect(screen.queryByTestId("limit-chevron", HIDDEN)).toBeNull();
    expect(screen.queryByTestId("limit-line", HIDDEN)).toBeNull();
    expect(within(screen.getByTestId("limit-section", HIDDEN)).queryByText(/календар|Серия/i)).toBeNull();
  });
});

describe("Today, the limit without a card (ЧЛ3)", () => {
  const withState = (over: Partial<DailyStateDto>) => {
    const fixture = todayFixture();
    return fakeApi({ today: jest.fn(async () => ({ ...fixture, state: { ...fixture.state, ...over } })) });
  };
  const calendarButton = () => screen.getByRole("button", { name: /^Сегодня можно/ });
  const calendarOpen = () => screen.queryByText("Октябрь – ноябрь 2026") !== null;

  it("stands on the screen itself: nothing around it has a fill, a corner or glass", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    const section = screen.getByTestId("limit-section", HIDDEN);
    expect(within(section).getByText("Сегодня можно")).toBeTruthy();
    for (let node: typeof section | null = screen.getByText("720\u00A0₴"); node && node !== section.parent; node = node.parent) {
      const style = StyleSheet.flatten(node.props.style) ?? {};
      expect(style.backgroundColor).toBeUndefined();
      expect(style.borderRadius).toBeUndefined();
      expect(node.props.glassEffectStyle).toBeUndefined();
    }
  });

  it("draws the figure large, with a «₴» half its size and quiet", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    const figure = await screen.findByText("720\u00A0₴");
    expect(StyleSheet.flatten(figure.props.style)).toMatchObject({ fontSize: 60, letterSpacing: -2, color: tokens.color.fg.default });
    const sign = within(figure).getByText("₴");
    expect(StyleSheet.flatten(sign.props.style)).toMatchObject({ fontSize: 30, color: tokens.color.fg.subtle });
  });

  it("the heading and the figure stand inside the one button; with nothing to explain, touching the figure opens the calendar (Н1а)", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(within(calendarButton()).getByText("720\u00A0₴")).toBeTruthy();
    expect(within(calendarButton()).getByText("Сегодня можно")).toBeTruthy();
    expect(calendarOpen()).toBe(false);
    await fireEvent.press(screen.getByText("720\u00A0₴"));
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
  });

  it("the whole arc opens the calendar, and the arc itself is inside the button", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(within(calendarButton()).getByTestId("limit-visual", HIDDEN)).toBeTruthy();
    await fireEvent.press(screen.getByTestId("limit-dial", HIDDEN));
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
  });

  it("the button is far larger than a touch target of 44 pt, and nothing is written under the amount", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    const style = StyleSheet.flatten(calendarButton().props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    expect(style.width).toBeGreaterThanOrEqual(tokens.touchMin);
    expect(within(calendarButton()).queryByText(/потрачено/i)).toBeNull();
  });

  it("is one button for VoiceOver", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(screen.getAllByRole("button", { name: /^Сегодня можно/ })).toHaveLength(1);
  });

  it.each([
    ["nothing left", { dailyLimit: 95000, leftToday: -60100, level: 0 }, "завтра снова 950\u00A0₴"],
    ["the day the shortage came on", { ...bridgeState(), level: 0, dailyLimit: 100000, leftToday: -1000000, shortageStart: { nextLimit: 45000 } }, "Новый лимит 450\u00A0₴ действует с завтра"],
  ])("%s: the line stands under the amount inside the button, and touching it opens the calendar", async (_name, state, line) => {
    await renderWith(<Today onOpenActivity={noop} />, withState(state));
    await screen.findByText(line);
    expect(within(calendarButton()).getByText("0\u00A0₴")).toBeTruthy();
    expect(within(calendarButton()).getByText(line)).toBeTruthy();
    expect(calendarOpen()).toBe(false);
    await fireEvent.press(screen.getByText(line));
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
  });

  it("with no limit the note under the arc still opens the calendar; the arc is its track alone", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 0, leftToday: -60100, level: 0 }));
    const note = await screen.findByText("До дохода дневного лимита нет.");
    expect(levelOf()).toBe("arc:none:0");
    expect(calendarButton().props.accessibilityHint).toBe("Открывает календарь");
    expect(calendarButton().props.accessibilityLabel).toBe("Сегодня можно 0\u00A0₴. До дохода дневного лимита нет.");
    expect(within(calendarButton()).getByText("Потрачено 601\u00A0₴")).toBeTruthy();
    expect(StyleSheet.flatten(calendarButton().props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    expect(within(calendarButton()).getByText("0\u00A0₴")).toBeTruthy();
    expect(calendarOpen()).toBe(false);
    await fireEvent.press(note);
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
  });

  describe("the order of the screen", () => {
    // A payment that waits: a question is no longer said under the sum (СБ6).
    const PHRASE = "Квартплата ждёт с 28 окт. Отметьте, если уже оплачено.";
    const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-10-28", kind: "obligation", currency: "UAH" }];
    const asked = () => fakeApi({ today: jest.fn(async () => todayFixture({ upcoming })) });
    const order = () => {
      const texts = screen.getAllByText(/./).map((t) => t.props.children);
      return (t: string) => {
        const at = texts.findIndex((c) => c === t);
        expect(at).toBeGreaterThanOrEqual(0);
        return at;
      };
    };

    it("the phrase of the day stands between the limit and «До дохода»", async () => {
      await renderWith(<Today onOpenActivity={noop} />, asked());
      await screen.findByText(PHRASE);
      const at = order();
      expect(at("Сегодня можно")).toBeLessThan(at(PHRASE));
      expect(at(PHRASE)).toBeLessThan(at("До дохода"));
    });

    it("the phrase of the day stays above the tab row (Н1б)", async () => {
      await renderWith(<Today onOpenActivity={noop} />, asked());
      await screen.findByText(PHRASE);
      const ids = drawnOrder();
      expect(ids).toEqual(expect.arrayContaining([PHRASE, "today-tabs", "until-income"]));
      expect(ids.indexOf(PHRASE)).toBeLessThan(ids.indexOf("today-tabs"));
      expect(ids.indexOf("today-tabs")).toBeLessThan(ids.indexOf("until-income"));
    });

    it("«План до дохода» stands in the «До дохода» tab, right under the figure and above the chart (Н1б)", async () => {
      const state = { ...bridgeState({ confirmed: true }), leftToday: 30000, level: 0.67 };
      const runway = { ...todayFixture().runway!, reserve: -320_000, zeroOn: "2026-11-06" };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state, runway })) }));
      await screen.findByText("План до дохода");
      const at = order();
      expect(at("Сегодня можно")).toBeLessThan(at("До дохода"));
      // The way out stands next to «не хватит к доходу».
      expect(at("не хватит к доходу, 7 ноя")).toBe(at("План до дохода") - 1);
      const panel = screen.getByTestId("until-income");
      expect(within(panel).getByRole("button", { name: "План до дохода: 450\u00A0₴ в день" })).toBeTruthy();
      const drawn = drawnOrder();
      expect(drawn).toEqual(expect.arrayContaining(["План до дохода", "runway-chart"]));
      expect(drawn.indexOf("План до дохода")).toBeLessThan(drawn.indexOf("runway-chart"));
      // Its text is what it was.
      expect(within(panel).getByText("450\u00A0₴ в день")).toBeTruthy();
      // It opens the plan, as before.
      await fireEvent.press(within(panel).getByRole("button", { name: "План до дохода: 450\u00A0₴ в день" }));
      expect(await screen.findByLabelText("Сумма в день")).toBeTruthy();
    });

    it("the plan's row belongs to its tab: another tab does not show it", async () => {
      const state = { ...bridgeState({ confirmed: true }), leftToday: 30000, level: 0.67 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
      await screen.findByText("План до дохода");
      await openTab("Платежи");
      expect(screen.queryByText("План до дохода")).toBeNull();
      await openTab("До дохода");
      expect(screen.getByText("План до дохода")).toBeTruthy();
    });

    it("an older server sends no runway: with no «До дохода» tab the plan's row stays under the phrase, still reachable", async () => {
      const state = { ...bridgeState({ confirmed: true }), leftToday: 30000, level: 0.67 };
      const old = todayFixture({ state });
      delete old.runway;
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old) }));
      expect(await screen.findByRole("button", { name: "План до дохода: 450\u00A0₴ в день" })).toBeTruthy();
      expect(screen.queryByText("До дохода")).toBeNull();
      await screen.findByRole("tab", { name: "Ноябрь" });
      const drawn = drawnOrder();
      expect(drawn).toEqual(expect.arrayContaining(["План до дохода", "today-tabs"]));
      expect(drawn.indexOf("План до дохода")).toBeLessThan(drawn.indexOf("today-tabs"));
    });
  });
});

describe("Today: the month (ЧЛ7, Н1б)", () => {
  it("the month is the third tab, named as the month; its panel shows the sum from «Итоги» and the two largest shares", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    // Only the loaded month has a tab.
    await openTab("Ноябрь");
    expect(tabNames()).toEqual(["До дохода", "Платежи", "Ноябрь"]);
    expect(screen.getByRole("tab", { name: "Ноябрь", selected: true })).toBeTruthy();
    const section = within(screen.getByTestId("month-section"));
    expect(section.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
    expect(section.getByText("потрачено")).toBeTruthy();
    expect(section.getByText("Продукты")).toBeTruthy();
    expect(section.getByText("8\u00A0800\u00A0₴")).toBeTruthy();
    expect(section.getByText("Кафе и рестораны")).toBeTruthy();
    expect(section.getByText("3\u00A0200\u00A0₴")).toBeTruthy();
    expect(section.queryByText("Транспорт")).toBeNull();
    // No average, no comparison, no hint, nothing to choose (Н1б).
    expect(screen.queryByText(/в среднем|% к |Нажмите/)).toBeNull();
    expect(section.queryByRole("button")).toBeNull();
    // The other panels are not on the screen.
    expect(screen.queryByTestId("until-income")).toBeNull();
    expect(screen.queryByTestId("payments-section")).toBeNull();
  });

  it("asks for «Итоги» of the current month once", async () => {
    const api = fakeApi();
    await renderWith(<Today onOpenActivity={noop} />, api);
    await screen.findByRole("tab", { name: "Ноябрь" });
    expect(api.insights).toHaveBeenCalledTimes(1);
    expect(api.insights).toHaveBeenCalledWith(undefined);
  });

  it("the whole panel opens «Итоги» when the screen is given a way there", async () => {
    const onOpenInsights = jest.fn();
    await renderWith(<Today onOpenActivity={noop} onOpenInsights={onOpenInsights} />, fakeApi());
    await openTab("Ноябрь");
    const panel = screen.getByRole("button", { name: /^Ноябрь\. Потрачено 18 220 ₴\./ });
    expect(panel).toBe(screen.getByTestId("month-section"));
    await fireEvent.press(panel);
    expect(onOpenInsights).toHaveBeenCalledTimes(1);
    // A touch on a row inside it is the same touch.
    await fireEvent.press(screen.getByText("Кафе и рестораны"));
    expect(onOpenInsights).toHaveBeenCalledTimes(2);
  });

  it("without a way to «Итоги» the panel is plain", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await openTab("Ноябрь");
    expect(within(screen.getByTestId("month-section")).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Ноябрь/ })).toBeNull();
  });

  it("an older server has no «Итоги»: no month's tab, the rest of the screen as it was", async () => {
    const insights = jest.fn(async () => null);
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ insights }));
    expect(await screen.findByText("Платежи")).toBeTruthy();
    expect(screen.getByText("Сегодня можно")).toBeTruthy();
    await waitFor(() => expect(insights).toHaveBeenCalled());
    await act(async () => undefined);
    expect(tabNames()).toEqual(["До дохода", "Платежи"]);
    expect(screen.queryByTestId("month-section")).toBeNull();
  });

  it("a failed request for «Итоги»: no month's tab and no error on the screen", async () => {
    const insights = jest.fn(async () => {
      throw new NetworkError();
    });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ insights }));
    expect(await screen.findByText("Платежи")).toBeTruthy();
    await waitFor(() => expect(insights).toHaveBeenCalled());
    await act(async () => undefined);
    expect(tabNames()).toEqual(["До дохода", "Платежи"]);
    expect(screen.queryByTestId("month-section")).toBeNull();
    expect(screen.queryByText(/Не получилось/)).toBeNull();
  });

  it("«Сегодня» does not wait for «Итоги»: with the request still out the limit and the payments are there", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ insights: jest.fn(() => new Promise(() => undefined)) }));
    expect(await screen.findByText("Сегодня можно")).toBeTruthy();
    expect(screen.getByText("Платежи")).toBeTruthy();
    expect(tabNames()).toEqual(["До дохода", "Платежи"]);
    expect(screen.getByTestId("until-income")).toBeTruthy();
    expect(screen.queryByTestId("month-section")).toBeNull();
  });

  it("a month with nothing spent has no tab", async () => {
    const insights = jest.fn(async () => insightsFixture({ spent: 0, previousSpent: 0, categories: [] }));
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ insights }));
    expect(await screen.findByText("Платежи")).toBeTruthy();
    await waitFor(() => expect(insights).toHaveBeenCalled());
    await act(async () => undefined);
    expect(tabNames()).toEqual(["До дохода", "Платежи"]);
    expect(screen.queryByTestId("month-section")).toBeNull();
  });

  it("a pull refreshes the month too, and the spinner does not wait for it", async () => {
    let n = 0;
    const insights = jest.fn(() => (n++ === 0 ? Promise.resolve(insightsFixture()) : new Promise<never>(() => undefined)));
    const api = fakeApi({ insights });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await openTab("Ноябрь");
    await screen.findByText("18\u00A0220\u00A0₴");
    await act(async () => {
      screen.getByTestId("today-scroll").props.refreshControl.props.onRefresh();
    });
    await waitFor(() => expect(insights).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId("today-scroll").props.refreshControl.props.refreshing).toBe(false));
    expect(api.today).toHaveBeenCalledTimes(2);
    // The month already on the screen stays while the new one is on its way, and so does the chosen tab.
    expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Ноябрь", selected: true })).toBeTruthy();
  });
});

describe("Today, the sheet «Как посчитан лимит» (ЧЛ4)", () => {
  /** The fixture's morning: 5 000 ₴ free over the 5 days to the income, 1 000 ₴ a day. */
  const parts: NonNullable<DailyStateDto["parts"]> = {
    own: 2_370_000,
    taxReserve: 170_000,
    obligationsDue: 1_700_000,
    goalDue: 0,
    borrowed: 0,
    free: 500_000,
    daysLeft: 5,
    share: 100_000,
    rule: "share",
    dailyLimit: 100_000,
  };
  const withState = (over: Partial<DailyStateDto>) => {
    const fixture = todayFixture();
    return fakeApi({ today: jest.fn(async () => ({ ...fixture, state: { ...fixture.state, ...over } })) });
  };
  /** The limit section: the arc with the sum in it, one button (Н1а). */
  const sum = () => screen.getByRole("button", { name: /^Сегодня можно/ });
  const sheetOpen = () => screen.queryByText("Как посчитан лимит") !== null;
  const calendarOpen = () => screen.queryByText("Октябрь – ноябрь 2026") !== null;

  it("touching the sum opens the sheet; neither «Как посчитано» nor what was spent is written on the screen (Н1а)", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ parts }));
    await screen.findByText("720\u00A0₴");
    expect(sum().props.accessibilityHint).toBe("Открывает расчёт лимита");
    expect(sum().props.accessibilityLabel).toBe("Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день");
    expect(StyleSheet.flatten(sum().props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    expect(screen.queryByText("Как посчитано")).toBeNull();
    expect(screen.queryByText(/потрачено/i)).toBeNull();
    expect(sheetOpen()).toBe(false);
    await fireEvent.press(sum());
    expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
    expect(screen.getByLabelText("Свои деньги на утро 23\u00A0700\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText("платежи и возврат займов до дохода −17\u00A0000\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText("Свободное — на 5 дней по 1\u00A0000\u00A0₴ в день")).toBeTruthy();
    // What the screen's line used to say is here.
    expect(screen.getByLabelText("Потрачено сегодня −280\u00A0₴")).toBeTruthy();
    // The total is the figure of the screen.
    expect(screen.getByLabelText("Сегодня можно 720\u00A0₴")).toBeTruthy();
    expect(calendarOpen()).toBe(false);
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(sheetOpen()).toBe(false));
  });

  it("the figure and the heading are inside that button: touching either opens the sheet, and VoiceOver has one button", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ parts }));
    await fireEvent.press(await screen.findByText("720\u00A0₴"));
    expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
    expect(calendarOpen()).toBe(false);
    expect(screen.getAllByRole("button", { name: /^Сегодня можно/ })).toHaveLength(1);
    expect(within(sum()).getByText("Сегодня можно")).toBeTruthy();
    expect(screen.queryByTestId("limit-figure", HIDDEN)).toBeNull();
  });

  it("the calendar opens from the sheet's last row, in the sheet's place (Н1а)", async () => {
    const fixture = todayFixture({ streak: 5 });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => ({ ...fixture, state: { ...fixture.state, parts } })) }));
    await fireEvent.press(await screen.findByText("720\u00A0₴"));
    expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
    expect(calendarOpen()).toBe(false);
    const link = screen.getByRole("button", { name: "Серия: 5 дней в лимите" });
    expect(link.props.accessibilityHint).toBe("Открывает календарь");
    await fireEvent.press(link);
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
    await waitFor(() => expect(sheetOpen()).toBe(false));
    // The calendar closes as before, back to the screen.
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(calendarOpen()).toBe(false));
    expect(sheetOpen()).toBe(false);
  });

  it("with no streak the sheet's last row is «Календарь лимитов»", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ parts }));
    await fireEvent.press(await screen.findByText("720\u00A0₴"));
    await screen.findByText("Как посчитан лимит");
    await fireEvent.press(screen.getByRole("button", { name: "Календарь лимитов" }));
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
  });

  it("an older server sends no parts: no sheet, and the sum opens the calendar, so it stays reachable (Н1а)", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("720\u00A0₴");
    expect(screen.queryByText("Как посчитано")).toBeNull();
    expect(sum().props.accessibilityHint).toBe("Открывает календарь");
    await fireEvent.press(screen.getByText("720\u00A0₴"));
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
    expect(sheetOpen()).toBe(false);
  });

  it("with no limit there is nothing to explain: the sum opens the calendar even with parts", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ dailyLimit: 0, leftToday: 0, level: 0, parts: { ...parts, own: 1_870_000, free: 0, share: 0, rule: "floor", dailyLimit: 0 } }));
    await screen.findByText("До дохода дневного лимита нет.");
    expect(screen.queryByText("Как посчитано")).toBeNull();
    expect(sum().props.accessibilityHint).toBe("Открывает календарь");
    await fireEvent.press(screen.getByText("0\u00A0₴"));
    expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
    expect(sheetOpen()).toBe(false);
  });

  it("an overspent day: the sum with «завтра снова» under it opens the sheet, and the sheet's total is the screen's «0 ₴»", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ leftToday: -60_100, level: 0, parts }));
    await screen.findByText("завтра снова 1\u00A0000\u00A0₴");
    await fireEvent.press(sum());
    expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
    expect(screen.getByLabelText("Потрачено сегодня −1\u00A0601\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText("Сегодня можно 0\u00A0₴")).toBeTruthy();
  });

  it("the day the shortage came on: the sheet says the new limit from tomorrow", async () => {
    await renderWith(<Today onOpenActivity={noop} />, withState({ ...bridgeState(), level: 0, dailyLimit: 100000, leftToday: -1000000, shortageStart: { nextLimit: 45000 }, parts }));
    await screen.findByText("Новый лимит 450\u00A0₴ действует с завтра");
    await fireEvent.press(sum());
    expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
    expect(screen.getAllByText("Новый лимит 450\u00A0₴ действует с завтра")).toHaveLength(2);
    expect(screen.getByLabelText("Сегодня можно 0\u00A0₴")).toBeTruthy();
  });

  it("a confirmed plan: the sheet's line about the plan opens «План до дохода» in its place", async () => {
    const plan = { ...parts, own: 673_000, free: -1_197_000, share: -239_400, rule: "plan" as const, dailyLimit: 45_000 };
    await renderWith(<Today onOpenActivity={noop} />, withState({ ...bridgeState({ confirmed: true }), parts: plan }));
    await screen.findByText("Сегодня можно");
    await fireEvent.press(sum());
    expect(await screen.findByText("Лимит — сумма из плана до дохода.")).toBeTruthy();
    expect(screen.queryByText(/на утро/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "План до дохода 450\u00A0₴ в день" }));
    expect(await screen.findByText("Не хватит на план")).toBeTruthy();
    expect(sheetOpen()).toBe(false);
  });
});

describe("Today, the entrance (ЧЛ8)", () => {
  const control = () => screen.getByTestId("today-scroll").props.refreshControl.props as { refreshing: boolean; onRefresh: () => void };
  /** The entrance key the limit's arc was last given: 0 when nothing plays. */
  const key = () => Number((screen.getByTestId("limit-visual", HIDDEN).props.accessibilityValue as { text: string }).text.split(":")[1]);
  const counting = () => screen.queryByTestId("limit-count", HIDDEN) !== null;
  const monthCounting = () => screen.queryByTestId("month-count", HIDDEN) !== null;
  const rowOpacity = () => Number(JSON.stringify(StyleSheet.flatten(screen.getByTestId("payment-appear-1").props.style).opacity));
  /** Waits until the entrance is over: the key is back to 0 and every figure has counted. */
  const over = async () => {
    await passTime(1800);
    expect(key()).toBe(0);
  };

  describe("with motion", () => {
    let reduceAgain: () => void;
    let motion: ReturnType<typeof watchMotion>;
    beforeEach(() => {
      reduceAgain = allowMotion();
      motion = watchMotion();
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
      motion.restore();
      reduceAgain();
    });

    it("plays once when the data first comes: the figure counts, the arc and the open tab's line get the key; then all is still", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi());
      await screen.findByText("Сегодня можно");
      expect(key()).toBe(1);
      expect(counting()).toBe(true);
      // Only what is on the screen moves (Н1б): once the chart of the open tab knows its width, its line over 1.4 s.
      // The payments' rows and the month's bar are behind their tabs and are not drawn at all.
      await fireEvent(screen.getByTestId("runway-chart"), "layout", { nativeEvent: { layout: { width: 342, height: 112 } } });
      expect(motion.asked().map((a) => a.duration)).toEqual([1400]);
      // The amount itself is on the screen from the first frame, and it is what VoiceOver is told.
      // It keeps its place with clear ink while the count is drawn over it, out of the flow and hidden from VoiceOver.
      expect(StyleSheet.flatten(screen.getByText("720\u00A0₴").props.style).color).toBe("transparent");
      const count = screen.getByTestId("limit-count", HIDDEN);
      expect(count).toHaveTextContent(/^\d{1,3} ₴$/);
      expect(StyleSheet.flatten(count.props.style)).toMatchObject({ position: "absolute", left: 0, top: 0, fontSize: tokens.type.hero.fontSize });
      expect(count.props.accessibilityElementsHidden).toBe(true);
      expect(screen.getByRole("button", { name: "Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день" })).toBeTruthy();
      await passTime(1000);
      expect(counting()).toBe(false);
      expect(StyleSheet.flatten(screen.getByText("720\u00A0₴").props.style).color).toBe(tokens.color.fg.default);
      expect(key()).toBe(1);
      await passTime(800);
      expect(key()).toBe(0);
      // Nothing was started again on the way, and nothing is left running.
      expect(motion.asked()).toHaveLength(1);
      const frames = jest.spyOn(globalThis, "requestAnimationFrame");
      await passTime(500);
      expect(frames).not.toHaveBeenCalled();
      frames.mockRestore();
    });

    it("does not play on a background refetch, a failed pull, a sheet or a re-render; plays again after a pull that brought data", async () => {
      const today = jest.fn(async () => todayFixture());
      const client = makeClient();
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today }), client);
      await screen.findByText("Сегодня можно");
      await over();

      // New figures from a background refetch appear in place. Its answer is held open, so the screen is drawn with
      // the request on its way before the data comes, as on the phone: an answer at once would skip that render.
      const state = { ...todayFixture().state, leftToday: 50_000, level: 0.5 };
      let answer: (v: ReturnType<typeof todayFixture>) => void = noop;
      today.mockImplementationOnce(() => new Promise((r) => (answer = r)));
      await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
      // The query tells the screen on a timer: let it, so the request on its way is drawn before the answer.
      await passTime(1);
      expect(client.isFetching({ queryKey: ["today"] })).toBe(1);
      expect(control().refreshing).toBe(false);
      expect(key()).toBe(0);
      await act(async () => answer(todayFixture({ state })));
      expect(await screen.findByText("500\u00A0₴")).toBeTruthy();
      expect(key()).toBe(0);
      expect(counting()).toBe(false);

      // A sheet opened and closed.
      await fireEvent.press(screen.getByRole("button", { name: /^Сегодня можно/ }));
      expect(key()).toBe(0);
      expect(counting()).toBe(false);

      // A pull that fails.
      today.mockImplementationOnce(async () => {
        throw new NetworkError();
      });
      await act(async () => control().onRefresh());
      await waitFor(() => expect(control().refreshing).toBe(false));
      expect(key()).toBe(0);
      expect(counting()).toBe(false);

      // A pull that brings data: the key is new in the very render that has the data.
      let finish: (v: ReturnType<typeof todayFixture>) => void = noop;
      today.mockImplementationOnce(() => new Promise((r) => (finish = r)));
      await act(async () => control().onRefresh());
      expect(key()).toBe(0);
      await act(async () => finish(todayFixture()));
      expect(screen.getByText("720\u00A0₴")).toBeTruthy();
      expect(key()).toBe(2);
      expect(counting()).toBe(true);
      await over();
      expect(counting()).toBe(false);
    });

    it("choosing a tab plays nothing, even while the entrance still runs; a pull that brings data plays on the open tab (Н1б)", async () => {
      const today = jest.fn(async () => todayFixture());
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today }));
      await screen.findByRole("tab", { name: "Ноябрь" });
      await fireEvent(screen.getByTestId("runway-chart"), "layout", { nativeEvent: { layout: { width: 342, height: 112 } } });
      // The entrance is on: the arc has its key and the line is being drawn.
      expect(key()).toBe(1);
      expect(motion.asked()).toHaveLength(1);

      // «Платежи» in the middle of it: the rows are simply there.
      await openTab("Платежи");
      expect(rowOpacity()).toBe(1);
      expect(motion.asked()).toHaveLength(1);
      // The month: the sum is its amount at once and the bar is whole.
      await openTab("Ноябрь");
      expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
      expect(monthCounting()).toBe(false);
      expect(motion.asked()).toHaveLength(1);
      // Back to «До дохода»: the line is not drawn again.
      await openTab("До дохода");
      await fireEvent(screen.getByTestId("runway-chart"), "layout", { nativeEvent: { layout: { width: 342, height: 112 } } });
      expect(motion.asked()).toHaveLength(1);
      // The rest of the screen went on as it was.
      expect(key()).toBe(1);
      await over();

      // And long after it, the same.
      await openTab("Платежи");
      expect(rowOpacity()).toBe(1);
      expect(motion.asked()).toHaveLength(1);

      // A pull that brings data plays the entrance of the tab that is open: the one payment's row.
      let finish: (v: ReturnType<typeof todayFixture>) => void = noop;
      today.mockImplementationOnce(() => new Promise((r) => (finish = r)));
      await act(async () => control().onRefresh());
      await act(async () => finish(todayFixture()));
      expect(key()).toBe(2);
      expect(screen.getByRole("tab", { name: "Платежи", selected: true })).toBeTruthy();
      expect(rowOpacity()).toBe(0);
      expect(motion.asked().slice(1)).toEqual([{ duration: 260, delay: 0 }]);
      await over();
    });

    it("the month that comes later than the rest only adds its tab; chosen, it is simply there; a pull on it plays its own entrance", async () => {
      let month: (v: ReturnType<typeof insightsFixture>) => void = noop;
      const insights = jest.fn(() => new Promise<ReturnType<typeof insightsFixture>>((r) => (month = r)));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ insights }));
      await screen.findByText("Сегодня можно");
      await over();
      expect(tabNames()).toEqual(["До дохода", "Платежи"]);
      const before = motion.asked().length;
      await act(async () => month(insightsFixture()));
      // The tab appears; the open one stays open and the screen stands still.
      expect(await screen.findByRole("tab", { name: "Ноябрь", selected: false })).toBeTruthy();
      expect(screen.getByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
      expect(motion.asked()).toHaveLength(before);
      expect(key()).toBe(0);
      expect(counting()).toBe(false);
      // Chosen while its own key is still live: no count and no growing bar.
      await openTab("Ноябрь");
      expect(screen.getByText("18\u00A0220\u00A0₴")).toBeTruthy();
      expect(monthCounting()).toBe(false);
      expect(motion.asked()).toHaveLength(before);
      await passTime(1800);

      // The month's answer to a pull comes after the spinner is gone: on its open tab it still plays, once.
      await act(async () => control().onRefresh());
      await waitFor(() => expect(control().refreshing).toBe(false));
      expect(monthCounting()).toBe(false);
      const pulled = motion.asked().length;
      await act(async () => month(insightsFixture()));
      await waitFor(() => expect(monthCounting()).toBe(true));
      // Only the month's bar grows.
      expect(motion.asked().slice(pulled)).toEqual([{ duration: 1000, delay: 0 }]);
      await passTime(1000);
      expect(monthCounting()).toBe(false);
    });

    it("when the month is the only tab, it plays its entrance as it comes", async () => {
      const old = todayFixture();
      delete old.runway;
      let month: (v: ReturnType<typeof insightsFixture>) => void = noop;
      const insights = jest.fn(() => new Promise<ReturnType<typeof insightsFixture>>((r) => (month = r)));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old), insights }));
      await screen.findByText("Сегодня можно");
      await over();
      expect(screen.queryByTestId("today-tabs")).toBeNull();
      await act(async () => month(insightsFixture()));
      expect(await screen.findByText("18\u00A0220\u00A0₴")).toBeTruthy();
      expect(monthCounting()).toBe(true);
      expect(motion.asked()).toEqual([{ duration: 1000, delay: 0 }]);
      await passTime(1800);
      expect(monthCounting()).toBe(false);
    });

    it("a day over the limit shows «0 ₴» with nothing to count", async () => {
      const state = { ...todayFixture().state, leftToday: -15_000, level: 0 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })) }));
      await screen.findByText("Сегодня можно");
      expect(screen.getByText("0\u00A0₴")).toBeTruthy();
      expect(counting()).toBe(false);
    });
  });

  it("under reduce motion nothing plays: everything is in its place at once, also after a pull", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByText("Сегодня можно");
    expect(key()).toBe(0);
    expect(counting()).toBe(false);
    await openTab("Платежи");
    expect(rowOpacity()).toBe(1);
    await openTab("Ноябрь");
    await screen.findByText("18\u00A0220\u00A0₴");
    expect(monthCounting()).toBe(false);
    await act(async () => control().onRefresh());
    await waitFor(() => expect(control().refreshing).toBe(false));
    expect(key()).toBe(0);
    expect(counting()).toBe(false);
    expect(monthCounting()).toBe(false);
    await openTab("Платежи");
    expect(rowOpacity()).toBe(1);
  });
});

describe("Today, the tabs under the sum (Н1б)", () => {
  const selected = () => screen.getAllByRole("tab").filter((t) => t.props.accessibilityState.selected).map((t) => t.props.accessibilityLabel as string);
  const panels = () => ["until-income", "payments-section", "month-section"].filter((id) => screen.queryByTestId(id) !== null);

  it("three tabs in their order, the first open; one panel at a time", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByRole("tab", { name: "Ноябрь" });
    expect(tabNames()).toEqual(["До дохода", "Платежи", "Ноябрь"]);
    expect(selected()).toEqual(["До дохода"]);
    expect(panels()).toEqual(["until-income"]);
    await openTab("Платежи");
    expect(selected()).toEqual(["Платежи"]);
    expect(panels()).toEqual(["payments-section"]);
    await openTab("Ноябрь");
    expect(selected()).toEqual(["Ноябрь"]);
    expect(panels()).toEqual(["month-section"]);
    await openTab("До дохода");
    expect(selected()).toEqual(["До дохода"]);
    expect(panels()).toEqual(["until-income"]);
    // The chosen tab pressed again stays chosen.
    await openTab("До дохода");
    expect(panels()).toEqual(["until-income"]);
  });

  it("the tabs are plain words, each tall enough to press; not the framed control", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await screen.findByRole("tab", { name: "Ноябрь" });
    for (const tab of screen.getAllByRole("tab")) {
      const style = StyleSheet.flatten(tab.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
      expect(style.backgroundColor).toBeUndefined();
      expect(style.borderWidth).toBeUndefined();
    }
    expect(StyleSheet.flatten(screen.getByText("До дохода").props.style).color).toBe(tokens.color.fg.strong);
    expect(StyleSheet.flatten(screen.getByText("Платежи").props.style).color).toBe(tokens.color.fg.muted);
  });

  it("a tab exists only when its section has something to draw: the month in December is «Декабрь»", async () => {
    const insights = jest.fn(async () => insightsFixture({ month: "2026-12", through: "2026-12-02", previous: { from: "2026-11-01", to: "2026-11-02" } }));
    const runway = { ...todayFixture().runway!, events: [] };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway, upcoming: [] })), insights }));
    expect(await screen.findByRole("tab", { name: "Декабрь" })).toBeTruthy();
    expect(tabNames()).toEqual(["До дохода", "Декабрь"]);
  });

  it("one tab left: its row is still drawn and its panel is open", async () => {
    const runway = { ...todayFixture().runway!, events: [] };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ runway, upcoming: [] })), insights: jest.fn(async () => null) }));
    expect(await screen.findByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
    expect(tabNames()).toEqual(["До дохода"]);
    expect(panels()).toEqual(["until-income"]);
  });

  it("no tab at all: no row and no panel, the notes still stand under the sum", async () => {
    const old = todayFixture({ badCases: [{ id: "low:1", text: "Заметка о деньгах." }] });
    delete old.runway;
    const insights = jest.fn(async () => null);
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old), insights }));
    expect(await screen.findByText("Заметка о деньгах.")).toBeTruthy();
    await waitFor(() => expect(insights).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByTestId("today-tabs")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(panels()).toEqual([]);
    expect(screen.getByText("Сегодня можно")).toBeTruthy();
  });

  it("the choice lives through a refresh; a chosen tab that is gone gives way to the first, and does not come back by itself", async () => {
    const paid = { ...todayFixture().runway!, events: [] };
    const today = jest.fn(async () => todayFixture());
    const client = makeClient();
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today }), client);
    await openTab("Платежи");
    // A refresh with the same payments: the tab stays chosen.
    await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
    await waitFor(() => expect(today).toHaveBeenCalledTimes(2));
    expect(selected()).toEqual(["Платежи"]);
    expect(panels()).toEqual(["payments-section"]);
    // The payment is paid: no «Платежи» any more, the first tab is open.
    today.mockImplementation(async () => todayFixture({ runway: paid, upcoming: [] }));
    await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Платежи" })).toBeNull());
    expect(selected()).toEqual(["До дохода"]);
    expect(panels()).toEqual(["until-income"]);
    // A new payment later: its tab is back, but the owner's place is where the screen put them.
    today.mockImplementation(async () => todayFixture());
    await act(async () => void client.refetchQueries({ queryKey: ["today"] }));
    expect(await screen.findByRole("tab", { name: "Платежи", selected: false })).toBeTruthy();
    expect(selected()).toEqual(["До дохода"]);
  });

  it("a tab that appears later does not take the choice away", async () => {
    let month: (v: ReturnType<typeof insightsFixture>) => void = noop;
    const insights = jest.fn(() => new Promise<ReturnType<typeof insightsFixture>>((r) => (month = r)));
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ insights }));
    await openTab("Платежи");
    await act(async () => month(insightsFixture()));
    expect(await screen.findByRole("tab", { name: "Ноябрь" })).toBeTruthy();
    expect(selected()).toEqual(["Платежи"]);
    expect(panels()).toEqual(["payments-section"]);
  });

  it("a sheet opened from a panel leaves the tab where it was", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi());
    await openTab("Платежи");
    await fireEvent.press(screen.getByRole("button", { name: "Квартплата, через 4 дня, 17\u00A0000\u00A0₴: отметить оплату" }));
    expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    expect(selected()).toEqual(["Платежи"]);
  });

  it("while the screen loads there is the skeleton with the place of the period switch (К3), and no tabs to press", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(() => new Promise<never>(() => undefined)) }));
    expect(await screen.findByTestId("today-skeleton")).toBeTruthy();
    // The skeleton has the shape of the capital screen since К3: no row of word tabs any more.
    expect(screen.getByTestId("skeleton-periods")).toBeTruthy();
    expect(screen.queryByTestId("skeleton-tabs")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });
});

describe("Today, the first launch (ЯВ20)", () => {
  const TITLE = "Сумма на день появится, когда вы добавите доход";
  const NOTE = "Название, примерная сумма и когда он обычно приходит. Изменить можно в любой момент.";
  /** A person who has never added an income: the bank has not been read, a payment is due today, a note is there. */
  const fresh = () =>
    todayFixture({
      notSetUp: true,
      syncStale: true,
      syncedAt: null,
      upcoming: [{ id: "1", name: "Квартплата", amount: 1700000, dueOn: "2026-11-02", kind: "obligation", currency: "UAH" }],
      badCases: [{ id: "bridge_over_plan:1", text: "Минус на картах больше, чем в плане до дохода, на 100 ₴." }],
    });
  /** The capital is known: without the first launch the capital screen would stand here. */
  const knownCapital = () => jest.fn(async () => ({ days: [capitalDayFixture("2026-11-02", 500_000)] }));

  it("instead of the limit says the sum comes with an income, and shows nothing else: no sync line, chart, tabs, capital or notes", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => fresh()), capital: knownCapital() }));
    expect(await screen.findByText(TITLE)).toBeTruthy();
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Добавить доход" })).toBeTruthy();
    await act(async () => undefined);
    // The empty arc with its heading, as on the mockup, and no figure in it; VoiceOver hears the phrase instead.
    expect(screen.getByText("Сегодня можно", HIDDEN)).toBeTruthy();
    expect(screen.queryByText("Сегодня можно")).toBeNull();
    expect(levelOf()).toBe("arc:none:0");
    expect(screen.queryByText(/₴/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Сегодня можно/ })).toBeNull();
    expect(screen.queryByText(/Банк ещё не обновлялся|Банк обновлялся/)).toBeNull();
    expect(screen.queryByTestId("runway-chart")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByTestId("today-tabs")).toBeNull();
    expect(screen.queryByTestId("day-phrase")).toBeNull();
    expect(screen.queryByText(/Мои деньги/)).toBeNull();
    expect(screen.queryByText(/Минус на картах/)).toBeNull();
    // The header stays: settings are one touch away.
    expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
  });

  it("«Добавить доход» opens the form «Новый доход»; once it is saved, «Сегодня» is the usual one", async () => {
    let setUp = false;
    const today = jest.fn(async () => (setUp ? todayFixture({ notSetUp: false }) : fresh()));
    const createExpectedIncome = jest.fn(async () => {
      setUp = true;
    });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today, createExpectedIncome }));
    await fireEvent.press(await screen.findByRole("button", { name: "Добавить доход" }));
    expect(await screen.findByText("Новый доход")).toBeTruthy();
    // The form as it is in «План»: a name, an amount and how it comes.
    expect(screen.getByLabelText("Название")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Без расписания" })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Название"), "Основная работа");
    await fireEvent.changeText(screen.getByLabelText("Сумма"), "40000");
    await fireEvent.changeText(screen.getByLabelText("С какого числа"), "5");
    await fireEvent.changeText(screen.getByLabelText("По какое число"), "7");
    await fireEvent.press(screen.getByRole("button", { name: "Сохранить доход" }));
    await waitFor(() =>
      expect(createExpectedIncome).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Основная работа", amount: 4_000_000, currency: "UAH", schedule: "monthly", window_start_day: 5, window_end_day: 7 }),
      ),
    );
    expect(await screen.findByText("720 ₴")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Новый доход")).toBeNull());
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Добавить доход" })).toBeNull();
    expect(await screen.findByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
  });

  it("a person who has added an income sees the usual «Сегодня», and so does a server that does not send the field", async () => {
    const old = todayFixture();
    delete old.notSetUp;
    for (const day of [todayFixture({ notSetUp: false }), old]) {
      const { unmount } = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => day) }));
      expect(await screen.findByText("720 ₴")).toBeTruthy();
      expect(screen.queryByText(TITLE)).toBeNull();
      expect(screen.queryByRole("button", { name: "Добавить доход" })).toBeNull();
      expect(await screen.findByRole("tab", { name: "До дохода" })).toBeTruthy();
      await unmount();
    }
  });
});
