import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { focusManager } from "@tanstack/react-query";
import { tokens } from "@hale/tokens";
import type { CapitalDayDto, CapitalDto, DailyStateDto, TodayDto } from "@hale/contracts";
import { Today } from "./Today";
import { capitalDayFixture, fakeApi, insightsFixture, makeClient, renderWith, todayFixture } from "../testing";
import { ApiError } from "../api/client";

jest.mock("../metal", () => {
  const { View } = require("react-native");
  return { LimitArc: () => <View testID="limit-visual" /> };
});
jest.mock("@react-native-community/slider", () => {
  const React = require("react");
  return { __esModule: true, default: (props: object) => React.createElement("Slider", props) };
});

const { color } = tokens;
const noop = () => undefined;
const HIDDEN = { includeHiddenElements: true };

/** The fixture's day: «Сегодня» is 2 November, the income is on the 7th. */
const TODAY = "2026-11-02";
/** A month of capital: ₴204,200 thirty days ago, ₴212,400 today, with days the server did not run on. */
const history = (): CapitalDayDto[] => [
  capitalDayFixture("2026-09-20", 19_000_000),
  capitalDayFixture("2026-10-03", 20_420_000),
  capitalDayFixture("2026-10-15", 19_800_000),
  capitalDayFixture("2026-10-26", 21_550_000),
  capitalDayFixture(TODAY, 21_240_000, { cards: -1_000_000, fop: 6_240_000, binance: 4_000_000, cash: 2_000_000, setAside: 10_500_000, loans: 500_000, creditUsed: 1_000_000 }),
];
/** A server that answers `GET /capital` with the rows of the span asked for, as the real one does. */
const capitalOf = (days: CapitalDayDto[]) => jest.fn(async (from: string, to: string): Promise<CapitalDto | null> => ({ days: days.filter((d) => d.date >= from && d.date <= to) }));
const colorOf = (node: { props: { style?: unknown } }) => (StyleSheet.flatten(node.props.style as never) as { color?: string } | undefined)?.color;
/** Everything drawn, in its order on the screen: each node's testID and each text. */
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
const bridge = (confirmed: boolean): DailyStateDto => ({
  mode: "bridge",
  daysLeft: 5,
  free: -1_197_000,
  dailyLimit: 45_000,
  leftToday: 45_000,
  level: 1,
  needsIncomeDate: false,
  bridge: { creditNeeded: 2_007_000, recommendedDaily: 45_000, maxDailyWithinCredit: 56_000, shortfall: 0, overPlan: false, confirmed },
});
const shortRunway = (): NonNullable<TodayDto["runway"]> => ({
  ...todayFixture().runway!,
  reserve: -1_197_000,
  zeroOn: "2026-11-06",
  points: [
    { date: "2026-11-02", balance: 728_000 },
    { date: "2026-11-06", balance: 503_000 },
    { date: "2026-11-07", balance: -1_197_000 },
  ],
});

describe("Today with the capital (К3)", () => {
  it("history: «Капитал», today's total, the change over 30 days, the chart's captions, the period switch and three rows", async () => {
    const api = fakeApi({ capital: capitalOf(history()) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    const head = await screen.findByTestId("capital-head");
    expect(within(head).getByText("Капитал")).toBeTruthy();
    expect(within(head).getByTestId("capital-total")).toHaveTextContent("₴212,400");
    expect(within(head).getByTestId("capital-change")).toHaveTextContent("+₴8,200 за 30 дней");
    // A rise is sage.
    expect(colorOf(screen.getByTestId("capital-change-amount"))).toBe(color.accent.signal);
    expect(head.props.accessibilityLabel).toBe("Капитал ₴212,400, +₴8,200 за 30 дней");
    expect(head.props.accessibilityHint).toBe("Открывает состав суммы");
    // The month is asked for by the day the server named: 30 days back from 2 November.
    expect(api.capital).toHaveBeenCalledWith("2026-10-03", TODAY);

    // The chart: one image for VoiceOver; under it the first day, «сегодня» and the income's day.
    const chart = screen.getByTestId("capital-chart");
    expect(chart.props.accessibilityRole).toBe("image");
    // The dashes end at today's capital moved by the runway: 212,400 + (13,280 − 35,000).
    expect(chart.props.accessibilityLabel).toBe("Капитал с 3 окт по сегодня: было ₴204,200, сейчас ₴212,400. К доходу 7 ноя — около ₴190,680.");
    expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("3 окт");
    expect(screen.getByTestId("capital-axis-today", HIDDEN)).toHaveTextContent("сегодня");
    expect(screen.getByTestId("capital-axis-end", HIDDEN)).toHaveTextContent("доход 7 ноя");

    expect(screen.getAllByRole("tab").map((t) => t.props.accessibilityLabel)).toEqual(["Неделя", "Месяц", "3 месяца", "Год"]);
    expect(screen.getByRole("tab", { name: "Месяц", selected: true })).toBeTruthy();

    await screen.findByTestId("capital-row-month");
    // The free money (`state.free`), not the runway's reserve (₴13,280 in this fixture).
    expect(screen.getByRole("button", { name: "Свободно до дохода: ₴18,000" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Платежи до дохода: 1, ₴17,000" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Потрачено в ноябре: ₴18,220" })).toBeTruthy();
    expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("1 · ₴17,000");
    expect(drawnOrder().filter((id) => id.startsWith("capital-row-") && !id.includes("value"))).toEqual(["capital-row-until", "capital-row-payments", "capital-row-month"]);

    // The arc and the word tabs are gone from this screen; so is the day's limit as a figure.
    expect(screen.queryByTestId("limit-section")).toBeNull();
    expect(screen.queryByTestId("today-tabs")).toBeNull();
    expect(screen.queryByText("Сегодня можно")).toBeNull();
    expect(screen.queryByTestId("until-income")).toBeNull();
    // The header is as it was.
    expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
    // No line of action on an ordinary day.
    expect(screen.queryByTestId("day-phrase")).toBeNull();
  });

  it("the line is drawn once the width is known: the past solid, the dashes from the runway's days", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
    const canvas = await screen.findByTestId("capital-canvas");
    expect(screen.queryByTestId("capital-line")).toBeNull();
    await fireEvent(canvas, "layout", { nativeEvent: { layout: { width: 342, height: 132 } } });
    // Three rows of the month up to today (3, 15, 26 October and today make four); six runway days and one payment's step.
    expect(screen.getByTestId("capital-line").props.accessibilityHint).toBe("past:4 future:7");
  });

  it("a fall is said with a real minus in the quiet text colour: not red, not sand", async () => {
    const days = [capitalDayFixture("2026-10-03", 21_550_000), capitalDayFixture(TODAY, 21_240_000)];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(days) }));
    expect(await screen.findByTestId("capital-change")).toHaveTextContent("−₴3,100 за 30 дней");
    expect(colorOf(screen.getByTestId("capital-change-amount"))).toBeUndefined();
    expect(colorOf(screen.getByTestId("capital-change"))).toBe(color.fg.muted);
  });

  it("with no row on the period's first day no change is said at all, and the line keeps its place", async () => {
    const days = [capitalDayFixture("2026-10-15", 19_800_000), capitalDayFixture(TODAY, 21_240_000)];
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(days) }));
    const change = await screen.findByTestId("capital-change");
    expect(change).toHaveTextContent("");
    expect(screen.queryByText(/за 30 дней/)).toBeNull();
    expect(screen.queryByText(/₴0/)).toBeNull();
    expect(screen.getByTestId("capital-head").props.accessibilityLabel).toBe("Капитал ₴212,400");
    expect(StyleSheet.flatten(change.props.style).minHeight).toBe(tokens.type.label.lineHeight);
  });

  it("the period switch asks for another span and keeps the screen while it loads; «Год» is 365 days back", async () => {
    let release: (dto: CapitalDto) => void = noop;
    const first = capitalOf(history());
    const capital = jest.fn((from: string, to: string) => (from === "2026-10-03" ? first(from, to) : new Promise<CapitalDto>((done) => (release = done))));
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
    await screen.findByTestId("capital-head");
    await fireEvent.press(screen.getByRole("tab", { name: "Год" }));
    expect(screen.getByRole("tab", { name: "Год", selected: true })).toBeTruthy();
    expect(capital).toHaveBeenLastCalledWith("2025-11-02", TODAY);
    // Still the capital, from the rows already here: no skeleton and not the old screen.
    expect(screen.queryByTestId("today-skeleton")).toBeNull();
    expect(screen.getByTestId("capital-total")).toHaveTextContent("₴212,400");
    // Those rows have none for the year's first day: no change is said yet.
    expect(screen.getByTestId("capital-change")).toHaveTextContent("");
    await act(async () => release({ days: [capitalDayFixture("2025-11-02", 15_000_000), ...history()] }));
    await waitFor(() => expect(screen.getByTestId("capital-change")).toHaveTextContent("+₴62,400 за год"));
    expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("2 ноя 2025");

    await fireEvent.press(screen.getByRole("tab", { name: "Неделя" }));
    expect(capital).toHaveBeenLastCalledWith("2026-10-26", TODAY);
    await fireEvent.press(screen.getByRole("tab", { name: "3 месяца" }));
    expect(capital).toHaveBeenLastCalledWith("2026-08-04", TODAY);
  });

  it("a period whose request fails leaves the screen on the rows it had", async () => {
    const first = capitalOf(history());
    const capital = jest.fn(async (from: string, to: string) => {
      if (from !== "2026-10-03") throw new ApiError(500);
      return first(from, to);
    });
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
    await screen.findByTestId("capital-head");
    await fireEvent.press(screen.getByRole("tab", { name: "Неделя" }));
    await waitFor(() => expect(capital).toHaveBeenCalledWith("2026-10-26", TODAY));
    await act(async () => undefined);
    expect(screen.getByTestId("capital-total")).toHaveTextContent("₴212,400");
    expect(screen.queryByText("Сегодня можно")).toBeNull();
  });

  it("only today's row: the dot and the dashes, no past and no change", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf([capitalDayFixture(TODAY, 21_240_000)]) }));
    const chart = await screen.findByTestId("capital-chart");
    expect(chart.props.accessibilityLabel).toBe("Капитал сегодня: ₴212,400. К доходу 7 ноя — около ₴190,680.");
    expect(screen.queryByTestId("capital-axis-from", HIDDEN)).toBeNull();
    expect(screen.getByTestId("capital-axis-today", HIDDEN)).toBeTruthy();
    expect(screen.getByTestId("capital-axis-end", HIDDEN)).toHaveTextContent("доход 7 ноя");
    expect(screen.getByTestId("capital-change")).toHaveTextContent("");
    await fireEvent(screen.getByTestId("capital-canvas"), "layout", { nativeEvent: { layout: { width: 342, height: 132 } } });
    expect(screen.getByTestId("capital-line").props.accessibilityHint).toBe("past:0 future:7");
  });

  it("no runway (an older «Сегодня»): no dashes, no row about the income, the month's row alone", async () => {
    const old = todayFixture();
    delete old.runway;
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old), capital: capitalOf(history()) }));
    const chart = await screen.findByTestId("capital-chart");
    expect(chart.props.accessibilityLabel).toBe("Капитал с 3 окт по сегодня: было ₴204,200, сейчас ₴212,400.");
    expect(screen.queryByTestId("capital-axis-end", HIDDEN)).toBeNull();
    await screen.findByTestId("capital-row-month");
    expect(screen.queryByTestId("capital-row-until")).toBeNull();
    expect(screen.queryByTestId("capital-row-payments")).toBeNull();
  });

  it("the mockup's numbers: ₴16,000 free over 8 days leaves a reserve of ₴0, and the row still says ₴16,000; its sheet keeps its own figure", async () => {
    const state: DailyStateDto = { ...todayFixture().state, daysLeft: 8, free: 1_600_000, dailyLimit: 200_000, leftToday: 200_000, level: 1 };
    const runway = { ...todayFixture().runway!, reserve: 0, events: [] };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state, runway, upcoming: [] })), capital: capitalOf(history()) }));
    expect(await screen.findByRole("button", { name: "Свободно до дохода: ₴16,000" })).toBeTruthy();
    expect(colorOf(screen.getByTestId("capital-row-value-until"))).toBe(color.fg.default);
    await fireEvent.press(screen.getByTestId("capital-row-until"));
    // The sheet says what is left by the income if the limit is held, in its own exact words.
    const sheet = within(await screen.findByTestId("sheet-panel"));
    expect(sheet.getByLabelText("До дохода 8 дней. ₴0 к доходу, 7 ноя.")).toBeTruthy();
    expect(sheet.getByText("около ₴2,000 в день")).toBeTruthy();
  });

  it("a little over the limit today is not a shortage: the reserve is below zero, the row is not sand", async () => {
    const state: DailyStateDto = { ...todayFixture().state, free: 1_550_000 };
    const runway = { ...todayFixture().runway!, reserve: -50_000 };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state, runway })), capital: capitalOf(history()) }));
    expect(await screen.findByRole("button", { name: "Свободно до дохода: ₴15,500" })).toBeTruthy();
    expect(colorOf(screen.getByTestId("capital-row-value-until"))).toBe(color.fg.default);
    expect(screen.queryByText(/Не хватает/)).toBeNull();
  });

  it("first days, nothing planned and nothing spent: the figure and the chart, and only the first row", async () => {
    const runway = { ...todayFixture().runway!, events: [] };
    const api = fakeApi({
      today: jest.fn(async () => todayFixture({ upcoming: [], runway })),
      insights: jest.fn(async () => insightsFixture({ spent: 0, categories: [] })),
      capital: capitalOf([capitalDayFixture(TODAY, 0)]),
    });
    await renderWith(<Today onOpenActivity={noop} />, api);
    expect(await screen.findByTestId("capital-total")).toHaveTextContent("₴0");
    await waitFor(() => expect(api.insights).toHaveBeenCalled());
    await act(async () => undefined);
    expect(drawnOrder().filter((id) => id.startsWith("capital-row-") && !id.includes("value"))).toEqual(["capital-row-until"]);
  });

  describe("the shortage", () => {
    const short = () => todayFixture({ state: bridge(true), runway: shortRunway() });

    it("the first row says what is missing, in sand; nothing on the screen is red", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => short()), capital: capitalOf(history()) }));
      const row = await screen.findByRole("button", { name: "Не хватает до дохода: ₴11,970" });
      expect(within(row).getByText("Не хватает до дохода")).toBeTruthy();
      expect(colorOf(screen.getByTestId("capital-row-value-until"))).toBe(color.limit.low);
      expect(screen.queryByText("Свободно до дохода")).toBeNull();
      expect(screen.queryByText(/−₴11,970/)).toBeNull();
    });

    it("the row opens the «До дохода» section as it is: «не хватает», the plan's row, and the day's amount as a hint", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => short()), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("До дохода")).toBeTruthy();
      expect(sheet.getByTestId("until-income")).toBeTruthy();
      expect(sheet.getByText("не хватает")).toBeTruthy();
      expect(sheet.getByRole("button", { name: "План до дохода: ₴450 в день" })).toBeTruthy();
      expect(sheet.getByText("около ₴450 в день")).toBeTruthy();
    });

    it("a plan not confirmed yet is asked for by the line of action, between the period switch and the rows", async () => {
      const today = todayFixture({ state: bridge(false), runway: shortRunway() });
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => today), capital: capitalOf(history()) }));
      await screen.findByTestId("capital-rows");
      const order = drawnOrder();
      expect(order.indexOf("capital-periods")).toBeLessThan(order.indexOf("day-phrase"));
      expect(order.indexOf("day-phrase")).toBeLessThan(order.indexOf("capital-rows"));
      await fireEvent.press(screen.getByTestId("day-phrase"));
      // The plan's own sheet: its title, with no plan's row on the screen yet.
      expect(await screen.findByText("План до дохода")).toBeTruthy();
    });
  });

  describe("the rows open their sections in a sheet", () => {
    it("«Свободно до дохода»: the figure with its caption, the chart, and «около ₴N в день» that leads to how the limit is counted", async () => {
      const parts: NonNullable<DailyStateDto["parts"]> = { own: 2_370_000, taxReserve: 170_000, obligationsDue: 1_700_000, goalDue: 0, borrowed: 0, free: 500_000, daysLeft: 5, share: 100_000, rule: "share", dailyLimit: 100_000 };
      const state: DailyStateDto = { ...todayFixture().state, daysLeft: 5, parts };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("к доходу, 7 ноя")).toBeTruthy();
      expect(sheet.getByTestId("runway-chart")).toBeTruthy();
      const hint = sheet.getByTestId("daily-hint");
      expect(hint).toHaveTextContent("около ₴1,000 в день");
      // The server explains the limit: the hint is a button, and «Как посчитан лимит» takes this sheet's place.
      expect(hint.props.accessibilityRole).toBe("button");
      expect(hint.props.accessibilityHint).toBe("Открывает расчёт лимита");
      await fireEvent.press(hint);
      expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
      expect(screen.queryByTestId("until-income")).toBeNull();
    });

    it("an older server does not explain the limit: «около ₴N в день» is plain text; with no limit it is not written", async () => {
      const view = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const hint = await screen.findByTestId("daily-hint");
      expect(hint).toHaveTextContent("около ₴1,000 в день");
      expect(hint.props.accessibilityRole).toBeUndefined();
      await view.unmount();

      const state: DailyStateDto = { ...todayFixture().state, dailyLimit: 0, leftToday: 0, level: 0 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      await screen.findByTestId("until-income");
      expect(screen.queryByTestId("daily-hint")).toBeNull();
    });

    it("«Платежи до дохода»: the payments' section; a payment pressed there opens «Оплачено» in the sheet's place", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-payments"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("Платежи до дохода")).toBeTruthy();
      const section = within(sheet.getByTestId("payments-section"));
      expect(section.getByText("Квартплата")).toBeTruthy();
      await fireEvent.press(section.getByRole("button", { name: /Квартплата.*отметить оплату/ }));
      await waitFor(() => expect(screen.queryByTestId("payments-section")).toBeNull());
      // «Оплачено» for that payment: its name as the title, the amount and the day under it.
      expect(await screen.findByText(/^₴17,000 · /)).toBeTruthy();
    });

    it("«Потрачено в ноябре»: the month's section, which leads to «Итоги»", async () => {
      const onOpenInsights = jest.fn();
      await renderWith(<Today onOpenActivity={noop} onOpenInsights={onOpenInsights} />, fakeApi({ capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-month"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("Ноябрь")).toBeTruthy();
      await fireEvent.press(sheet.getByTestId("month-section"));
      expect(onOpenInsights).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByTestId("month-section")).toBeNull());
    });
  });

  it("the figure opens «Из чего состоит»: the server's parts that are not zero, the loans with a minus, the credit as a quiet reference, the server's total", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
    await fireEvent.press(await screen.findByTestId("capital-head"));
    const sheet = within(await screen.findByTestId("sheet-panel"));
    expect(sheet.getByText("Из чего состоит")).toBeTruthy();
    const parts = within(sheet.getByTestId("capital-parts"));
    expect(parts.getByLabelText("Карты: −₴10,000, в том числе долг по кредитке ₴10,000")).toBeTruthy();
    expect(parts.getByLabelText("ФОП: ₴62,400")).toBeTruthy();
    expect(parts.getByLabelText("Binance: ₴40,000")).toBeTruthy();
    expect(parts.getByLabelText("Наличные: ₴20,000")).toBeTruthy();
    expect(parts.getByLabelText("Отложено: ₴105,000")).toBeTruthy();
    expect(parts.getByLabelText("Займы: −₴5,000")).toBeTruthy();
    expect(parts.getByLabelText("Капитал: ₴212,400")).toBeTruthy();
    expect(parts.getByText("в том числе долг по кредитке ₴10,000")).toBeTruthy();
  });

  it("parts that are zero are not listed", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf([capitalDayFixture(TODAY, 500_000)]) }));
    await fireEvent.press(await screen.findByTestId("capital-head"));
    const parts = within(await screen.findByTestId("capital-parts"));
    expect(parts.getByLabelText("Карты: ₴5,000")).toBeTruthy();
    for (const gone of ["ФОП", "Binance", "Наличные", "Отложено", "Займы"]) expect(parts.queryByText(gone)).toBeNull();
    expect(parts.queryByText(/долг по кредитке/)).toBeNull();
  });

  it("several payments due today: the line of action opens the payments' sheet", async () => {
    const upcoming = [
      { id: "1", name: "Квартплата", amount: 1_700_000, dueOn: TODAY, kind: "obligation", currency: "UAH" },
      { id: "2", name: "Интернет", amount: 30_000, dueOn: TODAY, kind: "obligation", currency: "UAH" },
    ];
    const runway = {
      ...todayFixture().runway!,
      events: [
        { id: "1", date: TODAY, name: "Квартплата", amount: 1_700_000 },
        { id: "2", date: TODAY, name: "Интернет", amount: 30_000 },
      ],
    };
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })), capital: capitalOf(history()) }));
    await fireEvent.press(await screen.findByText("Сегодня 2 платежа: ₴17,300"));
    expect(await screen.findByTestId("payments-section")).toBeTruthy();
  });

  describe("without the capital the screen is the one it was", () => {
    const old = async () => {
      expect(await screen.findByText("Сегодня можно")).toBeTruthy();
      expect(screen.getByTestId("limit-section")).toBeTruthy();
      expect(await screen.findByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
      expect(screen.getByTestId("until-income")).toBeTruthy();
      expect(screen.queryByTestId("capital-head")).toBeNull();
      expect(screen.queryByTestId("capital-chart")).toBeNull();
      expect(screen.queryByTestId("capital-periods")).toBeNull();
      expect(screen.queryByText("Капитал")).toBeNull();
    };

    it("an older server has no `GET /capital`", async () => {
      const api = fakeApi({ capital: jest.fn(async () => null) });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await old();
      expect(api.capital).toHaveBeenCalledTimes(1);
    });

    it("the capital's request failed", async () => {
      await renderWith(
        <Today onOpenActivity={noop} />,
        fakeApi({
          capital: jest.fn(async () => {
            throw new ApiError(500);
          }),
        }),
      );
      await old();
    });

    it("the server has no row for today yet", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history().slice(0, 4)) }));
      await old();
    });
  });

  describe("a screen that can be drawn is never replaced by the skeleton", () => {
    it("«Сегодня» is here and the capital is still on its way (a slow or hung request): the screen it was is drawn at once, and gives way when the capital arrives", async () => {
      let release: (dto: CapitalDto) => void = noop;
      const capital = jest.fn(() => new Promise<CapitalDto>((done) => (release = done)));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
      expect(await screen.findByText("Сегодня можно")).toBeTruthy();
      await waitFor(() => expect(capital).toHaveBeenCalled());
      expect(screen.queryByTestId("today-skeleton")).toBeNull();
      expect(screen.queryByTestId("capital-head")).toBeNull();
      // Everything of the screen is reachable while the request hangs.
      expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
      expect(screen.getByTestId("today-scroll").props.refreshControl).toBeTruthy();
      await act(async () => release({ days: history() }));
      expect(await screen.findByTestId("capital-head")).toBeTruthy();
      expect(screen.queryByText("Сегодня можно")).toBeNull();
    });

    it("a cold start with «Сегодня» and the capital both in the cache draws the capital screen at once, before any answer", async () => {
      const client = makeClient();
      client.setQueryData(["today"], todayFixture());
      // As the cache stores it: the default period's rows, without their items.
      client.setQueryData(["capital", "2026-10-03", TODAY], { days: history().map((d) => ({ ...d, items: [] })) });
      const hung = () => new Promise<never>(() => undefined);
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(hung), capital: jest.fn(hung) }), client);
      expect(screen.getByTestId("capital-total")).toHaveTextContent("₴212,400");
      expect(screen.getByTestId("capital-change")).toHaveTextContent("+₴8,200 за 30 дней");
      expect(screen.queryByTestId("today-skeleton")).toBeNull();
      await fireEvent.press(screen.getByTestId("capital-head"));
      expect(within(await screen.findByTestId("capital-parts")).getByLabelText("Капитал: ₴212,400")).toBeTruthy();
    });

    /** «Сегодня» of 2 November is on the screen; the next answer is for 3 November, and the capital for that day is held. */
    const nextDay = async (answer: () => Promise<CapitalDto | null>) => {
      const first = capitalOf(history());
      const capital = jest.fn((from: string, to: string) => (to === TODAY ? first(from, to) : answer()));
      const today = jest.fn(async () => todayFixture());
      const api = fakeApi({ today, capital });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await screen.findByTestId("capital-head");
      today.mockResolvedValue(todayFixture({ date: "2026-11-03" }));
      await act(async () => screen.getByTestId("today-scroll").props.refreshControl.props.onRefresh());
      await waitFor(() => expect(capital).toHaveBeenCalledWith("2026-10-04", "2026-11-03"));
      return api;
    };

    it("a new day begins while the screen is open: yesterday's capital stays on the screen until the new day's arrives", async () => {
      let release: (dto: CapitalDto) => void = noop;
      await nextDay(() => new Promise<CapitalDto>((done) => (release = done)));
      expect(screen.getByTestId("capital-head")).toBeTruthy();
      expect(screen.getByTestId("capital-total")).toHaveTextContent("₴212,400");
      expect(screen.queryByTestId("today-skeleton")).toBeNull();
      expect(screen.queryByText("Сегодня можно")).toBeNull();
      expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
      await act(async () => release({ days: [...history(), capitalDayFixture("2026-11-03", 21_500_000)] }));
      await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("₴215,000"));
    });

    it("the new day's capital did not come (the request failed, or the server has no row yet): the screen is the one it was, not yesterday's figure under today's name", async () => {
      await nextDay(() => Promise.reject(new ApiError(500)));
      expect(await screen.findByText("Сегодня можно")).toBeTruthy();
      expect(screen.queryByTestId("capital-head")).toBeNull();
      expect(screen.queryByTestId("today-skeleton")).toBeNull();
    });
  });

  it("whatever asks for «Сегодня» again after a change asks for the capital too: «Оплачено» for a payment", async () => {
    const api = fakeApi({ capital: capitalOf(history()) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await fireEvent.press(await screen.findByTestId("capital-row-payments"));
    await fireEvent.press(within(await screen.findByTestId("payments-section")).getByRole("button", { name: /Квартплата.*отметить оплату/ }));
    expect(api.capital).toHaveBeenCalledTimes(1);
    await fireEvent.press(await screen.findByRole("button", { name: "Оплачено" }));
    await waitFor(() => expect(api.markPaid).toHaveBeenCalled());
    await waitFor(() => expect(api.capital).toHaveBeenCalledTimes(2));
    expect(api.today).toHaveBeenCalledTimes(2);
  });

  it("a pull asks for the capital again, and so does coming back to the app", async () => {
    const days = history();
    const api = fakeApi({ capital: capitalOf(days) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await screen.findByTestId("capital-head");
    expect(api.capital).toHaveBeenCalledTimes(1);

    days[4] = capitalDayFixture(TODAY, 21_300_000);
    await act(async () => screen.getByTestId("today-scroll").props.refreshControl.props.onRefresh());
    await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("₴213,000"));
    expect(api.capital).toHaveBeenCalledTimes(2);
    expect(api.today).toHaveBeenCalledTimes(2);

    days[4] = capitalDayFixture(TODAY, 21_400_000);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("₴214,000"));
    expect(api.capital).toHaveBeenCalledTimes(3);
    focusManager.setFocused(undefined);
  });
});
