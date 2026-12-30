import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { Dimensions, StyleSheet } from "react-native";
import { focusManager } from "@tanstack/react-query";
import { tokens } from "@hale/tokens";
import type { CapitalDayDto, CapitalDto, DailyStateDto, TodayDto } from "@hale/contracts";
import { Today } from "./Today";
import { capitalDayFixture, fakeApi, insightsFixture, makeClient, memoryStore, renderWith, todayFixture } from "../testing";
import { HIDE_AMOUNTS_KEY, PrivacyProvider } from "../privacy";
import { ApiError } from "../api/client";
import { CHART_TEXT_MAX } from "../runwayChart";
import { CAPITAL_LAYOUT } from "../components/today/capitalLayout";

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
/** A month of days: 204 200 ₴ thirty days ago, 212 400 ₴ today, with days the server did not run on. */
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
const rowKeys = () => drawnOrder().filter((id) => /^capital-row-(until|payments|month)$/.test(id));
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
/** The chart's canvas, 320 points wide: with its edges the month's four days stand at 10, 130, 240 and 310. */
const layCanvas = async () => {
  const canvas = await screen.findByTestId("capital-canvas");
  await fireEvent(canvas, "layout", { nativeEvent: { layout: { width: 320, height: 180 } } });
  return canvas;
};
const touch = (canvas: ReturnType<typeof screen.getByTestId>, type: "responderGrant" | "responderMove" | "responderRelease" | "responderTerminate", x = 0, y = 0) =>
  fireEvent(canvas, type, { nativeEvent: { locationX: x, pageX: x, pageY: y } });
const line = () => screen.getByTestId("capital-line").props.accessibilityHint as string;
const period = (name: string) => screen.getByRole("button", { name });
/** The screen says nothing that passes an earlier figure for the day's. */
const expectDated = (date: string, total: string) => {
  expect(screen.getByTestId("capital-title")).toHaveTextContent(`Мои деньги на ${date}`);
  expect(screen.getByTestId("capital-total")).toHaveTextContent(total);
  expect(screen.getByTestId("capital-head").props.accessibilityLabel).toMatch(new RegExp(`^Мои деньги на ${date}: `));
  expect(screen.getByTestId("capital-axis-to", HIDDEN)).toHaveTextContent(date);
  expect(screen.queryByText("сегодня", HIDDEN)).toBeNull();
  expect(screen.queryByText("Сегодня можно")).toBeNull();
  expect(screen.queryByTestId("today-skeleton")).toBeNull();
};

describe("«Обзор»: Today with the capital (К3)", () => {
  describe("an ordinary day", () => {
    it("«Мои деньги» with a chevron, today's total, the change over the month, the chart with its scale and dates, the period switch and three rows", async () => {
      const api = fakeApi({ capital: capitalOf(history()) });
      await renderWith(<Today onOpenActivity={noop} />, api);
      const head = await screen.findByTestId("capital-head");
      expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги");
      expect(within(head).getByTestId("icon-chevron")).toBeTruthy();
      expect(within(head).getByTestId("capital-total")).toHaveTextContent("212\u00A0400\u00A0₴");
      expect(within(head).getByTestId("capital-change")).toHaveTextContent("+8\u00A0200\u00A0₴ за месяц");
      // A rise is sage.
      expect(colorOf(screen.getByTestId("capital-change-amount"))).toBe(color.accent.signal);
      expect(head.props.accessibilityLabel).toBe("Мои деньги 212\u00A0400\u00A0₴, +8\u00A0200\u00A0₴ за месяц");
      expect(head.props.accessibilityHint).toBe("Открывает состав суммы");
      // The month is asked for by the day the server named: 30 days back from 2 November.
      expect(api.capital).toHaveBeenCalledWith("2026-10-03", TODAY);

      // The chart: one image for VoiceOver, by its real dates.
      const chart = screen.getByTestId("capital-chart");
      expect(chart.props.accessibilityRole).toBe("image");
      expect(chart.props.accessibilityLabel).toBe("Мои деньги с 3 окт по 2 ноя: было 204\u00A0200\u00A0₴, стало 212\u00A0400\u00A0₴.");
      // The scale at the left, in round thousands; the first and the last day under the line, as dates.
      expect(within(screen.getByTestId("capital-scale", HIDDEN)).getAllByText(/./, HIDDEN).map((t) => t.props.children)).toEqual(["180\u00A0тыс.", "200\u00A0тыс.", "220\u00A0тыс."]);
      expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("3 окт");
      expect(screen.getByTestId("capital-axis-to", HIDDEN)).toHaveTextContent("2 ноя");
      // No forecast: nothing is drawn or said past the last day.
      expect(screen.queryByText(/^доход \d|^сегодня$/, HIDDEN)).toBeNull();
      expect(chart.props.accessibilityLabel).not.toMatch(/доход/i);

      // Two periods, in the app's segmented control; «Месяц» chosen.
      expect(within(screen.getByTestId("capital-periods")).getAllByRole("button").map((b) => b.props.accessibilityLabel)).toEqual(["Неделя", "Месяц"]);
      expect(period("Месяц").props.accessibilityState.selected).toBe(true);
      expect(screen.queryByText(/3 месяца|Год|Почему/)).toBeNull();

      await screen.findByTestId("capital-row-month");
      expect(rowKeys()).toEqual(["capital-row-until", "capital-row-payments", "capital-row-month"]);
      // The free money (`state.free`), with the day it is counted to; the payments' sum with the nearest one's day.
      expect(screen.getByRole("button", { name: "Свободно до дохода: 18\u00A0000\u00A0₴. До 7 ноя · платежи учтены" })).toBeTruthy();
      expect(screen.getByTestId("capital-row-note-until")).toHaveTextContent("До 7 ноя · платежи учтены");
      expect(screen.getByRole("button", { name: "Платежи до дохода: 17\u00A0000\u00A0₴. Ближайший — 6 ноя" })).toBeTruthy();
      expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("17\u00A0000\u00A0₴");
      expect(screen.getByTestId("capital-row-note-payments")).toHaveTextContent("Ближайший — 6 ноя");
      expect(screen.getByRole("button", { name: "Потрачено в этом месяце: 18\u00A0220\u00A0₴" })).toBeTruthy();
      expect(screen.queryByTestId("capital-row-note-month")).toBeNull();
      for (const key of ["until", "payments", "month"]) expect(within(screen.getByTestId(`capital-row-chevron-${key}`)).getByTestId("icon-chevron")).toBeTruthy();

      // The arc and the word tabs are gone from this screen; so is the day's limit as a figure.
      expect(screen.queryByTestId("limit-section")).toBeNull();
      expect(screen.queryByTestId("today-tabs")).toBeNull();
      expect(screen.queryByText(/Сегодня можно|Капитал/)).toBeNull();
      expect(screen.queryByTestId("until-income")).toBeNull();
      // No line of action on an ordinary day.
      expect(screen.queryByTestId("day-phrase")).toBeNull();
    });

    it("the header carries the wordmark at the left, a header for VoiceOver, and keeps its buttons", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      const mark = await screen.findByTestId("wordmark");
      expect(mark).toHaveTextContent("hale");
      expect(mark.props.accessibilityRole).toBe("header");
      expect(mark.props.accessibilityLabel).toBe("Hale");
      expect(colorOf(mark)).toBe(color.fg.strong);
      expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
      expect(screen.getByLabelText("Вопросов нет")).toBeTruthy();
      expect(screen.queryByText(/Демо/)).toBeNull();
      const order = drawnOrder();
      expect(order.indexOf("wordmark")).toBeLessThan(order.indexOf("icon-settings"));
    });

    it("the line is drawn once the width is known: one stretch through the month's days, the dot on the last", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      expect(screen.queryByTestId("capital-line")).toBeNull();
      await layCanvas();
      expect(line()).toBe("days:4 runs:own4 selected:null");
    });

    it("a fall is said with a real minus in the quiet text colour: not red, not sand", async () => {
      const days = [capitalDayFixture("2026-10-03", 21_550_000), capitalDayFixture(TODAY, 21_240_000)];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(days) }));
      expect(await screen.findByTestId("capital-change")).toHaveTextContent("−3\u00A0100\u00A0₴ за месяц");
      expect(colorOf(screen.getByTestId("capital-change-amount"))).toBeUndefined();
      expect(colorOf(screen.getByTestId("capital-change"))).toBe(color.fg.muted);
    });

    it("with no row on the period's first day no change is said at all, and the line keeps its place", async () => {
      const days = [capitalDayFixture("2026-10-15", 19_800_000), capitalDayFixture(TODAY, 21_240_000)];
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(days) }));
      const change = await screen.findByTestId("capital-change");
      expect(change).toHaveTextContent("");
      expect(screen.queryByText(/за месяц/)).toBeNull();
      expect(screen.getByTestId("capital-head").props.accessibilityLabel).toBe("Мои деньги 212\u00A0400\u00A0₴");
      expect(StyleSheet.flatten(change.props.style).minHeight).toBe(tokens.type.label.lineHeight);
    });

    it("only today's row: the dot alone at the right end, its date under it, no line and no change", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf([capitalDayFixture(TODAY, 21_240_000)]) }));
      const chart = await screen.findByTestId("capital-chart");
      expect(chart.props.accessibilityLabel).toBe("Мои деньги на 2 ноя: 212\u00A0400\u00A0₴.");
      expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("");
      expect(screen.getByTestId("capital-axis-to", HIDDEN)).toHaveTextContent("2 ноя");
      expect(screen.getByTestId("capital-change")).toHaveTextContent("");
      await layCanvas();
      expect(line()).toBe("days:1 runs: selected:null");
    });
  });

  describe("a finger on the chart", () => {
    it("shows the nearest day that has a row — its date and sum — moves along the days sideways, and goes away when lifted", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      const canvas = await layCanvas();
      expect(screen.queryByTestId("capital-tip", HIDDEN)).toBeNull();
      // Nearer to 15 October (at 130) than to the 3rd (at 10) or the 26th (at 240).
      await touch(canvas, "responderGrant", 150);
      expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("15 окт");
      expect(screen.getByTestId("capital-tip-sum", HIDDEN)).toHaveTextContent("198\u00A0000\u00A0₴");
      expect(line()).toBe("days:4 runs:own4 selected:1");
      // Still a tap: the page may take the touch.
      expect(canvas.props.onResponderTerminationRequest()).toBe(true);
      await touch(canvas, "responderMove", 230);
      expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("26 окт");
      expect(screen.getByTestId("capital-tip-sum", HIDDEN)).toHaveTextContent("215\u00A0500\u00A0₴");
      // Moving along the days holds the touch: the page does not scroll under the finger.
      expect(canvas.props.onResponderTerminationRequest()).toBe(false);
      await touch(canvas, "responderMove", 400);
      expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("2 ноя");
      await touch(canvas, "responderRelease");
      expect(screen.queryByTestId("capital-tip", HIDDEN)).toBeNull();
      expect(line()).toBe("days:4 runs:own4 selected:null");
    });

    it("does not fight the page: a move up or down gives the touch to the scroll and the pull, and the note goes away", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      const canvas = await layCanvas();
      await touch(canvas, "responderGrant", 150);
      expect(screen.getByTestId("capital-tip", HIDDEN)).toBeTruthy();
      await touch(canvas, "responderMove", 152, 30);
      expect(screen.queryByTestId("capital-tip", HIDDEN)).toBeNull();
      expect(canvas.props.onResponderTerminationRequest()).toBe(true);
      // Whatever the finger does next, this touch is the page's.
      await touch(canvas, "responderMove", 240, 30);
      expect(screen.queryByTestId("capital-tip", HIDDEN)).toBeNull();
      await touch(canvas, "responderTerminate");
      expect(line()).toBe("days:4 runs:own4 selected:null");
    });

    it("the note takes no touch and is hidden from VoiceOver, which has the chart's own sentence", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      const canvas = await layCanvas();
      await touch(canvas, "responderGrant", 150);
      const tip = screen.getByTestId("capital-tip", HIDDEN);
      expect(tip.props.pointerEvents).toBe("none");
      expect(tip.props.accessibilityElementsHidden).toBe(true);
      expect(screen.queryByTestId("capital-tip")).toBeNull();
      expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toMatch(/^Мои деньги с 3 окт по 2 ноя/);
    });
  });

  describe("with a larger system text (Н6)", () => {
    const JEST_FONT_SCALE = Dimensions.get("window").fontScale;
    const textSize = (fontScale: number) => act(() => Dimensions.set({ window: { ...Dimensions.get("window"), fontScale }, screen: Dimensions.get("screen") }));
    afterEach(() => textSize(JEST_FONT_SCALE));
    const widthOf = (id: string) => StyleSheet.flatten(screen.getByTestId(id, HIDDEN).props.style).width as number;

    it("the captions grow with it up to a bound, and so do the scale's column and the note", async () => {
      const sizesAt = async (fontScale: number) => {
        await textSize(fontScale);
        const { unmount } = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
        const canvas = await layCanvas();
        await touch(canvas, "responderGrant", 150);
        const captions = [
          ...within(screen.getByTestId("capital-scale", HIDDEN)).getAllByText(/./, HIDDEN),
          screen.getByTestId("capital-axis-from", HIDDEN),
          screen.getByTestId("capital-axis-to", HIDDEN),
          screen.getByTestId("capital-tip-date", HIDDEN),
          screen.getByTestId("capital-tip-sum", HIDDEN),
        ];
        for (const c of captions) {
          expect(c.props.allowFontScaling).not.toBe(false);
          expect(c.props.maxFontSizeMultiplier).toBe(CHART_TEXT_MAX);
        }
        const sizes = { scale: widthOf("capital-scale"), tip: widthOf("capital-tip"), axis: StyleSheet.flatten(screen.getByTestId("capital-axis", HIDDEN).props.style).height as number };
        await unmount();
        return sizes;
      };
      const usual = await sizesAt(1);
      expect(usual.scale).toBe(CAPITAL_LAYOUT.scale);
      expect(usual.axis).toBe(CAPITAL_LAYOUT.axis);
      const large = await sizesAt(1.2);
      expect(large.scale).toBeCloseTo(CAPITAL_LAYOUT.scale * 1.2);
      expect(large.axis).toBeCloseTo(CAPITAL_LAYOUT.axis * 1.2);
      expect(large.tip).toBeCloseTo(usual.tip * 1.2);
      const huge = await sizesAt(3.1);
      expect(huge.scale).toBeCloseTo(CAPITAL_LAYOUT.scale * CHART_TEXT_MAX);
      expect(huge.tip).toBeCloseTo(usual.tip * CHART_TEXT_MAX);
    });
  });

  describe("restored days are an estimate (К2)", () => {
    const restored = () => history().map((d) => (d.date < "2026-10-26" ? { ...d, restored: true, carried: ["binance"] } : d));

    it("their stretch of the line is drawn apart from the server's own days, and the chart says so aloud", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(restored()) }));
      await layCanvas();
      // 3 and 15 October are restored: the stretch up to the 26th is an estimate, the rest the server's own.
      expect(line()).toBe("days:4 runs:estimate3,own2 selected:null");
      expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toBe("Мои деньги с 3 окт по 2 ноя: было 204\u00A0200\u00A0₴, стало 212\u00A0400\u00A0₴. Часть дней — оценка.");
    });

    it("a touched restored day is marked «оценка»; a day of the server's own is not", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(restored()) }));
      const canvas = await layCanvas();
      await touch(canvas, "responderGrant", 150);
      expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("15 окт · оценка");
      await touch(canvas, "responderMove", 240);
      expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("26 окт");
    });

    it("a change counted from a restored day says it is an estimate, in one phrase", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(restored()) }));
      expect(await screen.findByTestId("capital-change")).toHaveTextContent("+8\u00A0200\u00A0₴ за месяц · оценка");
      expect(screen.getByTestId("capital-head").props.accessibilityLabel).toBe("Мои деньги 212\u00A0400\u00A0₴, +8\u00A0200\u00A0₴ за месяц · оценка");
      // Over the week both days are the server's own.
      await fireEvent.press(period("Неделя"));
      await waitFor(() => expect(screen.getByTestId("capital-change")).toHaveTextContent("−3\u00A0100\u00A0₴ за неделю"));
      expect(screen.queryByText(/оценка/)).toBeNull();
    });
  });

  describe("the period switch", () => {
    it("has the former two periods, «Неделя» and «Месяц», however many days the server keeps (СБ5: the longer ones are of «Итоги»)", async () => {
      // A row for each of 200 days up to today: on «Итоги» that is enough for «3 мес» and «Год».
      const year: CapitalDayDto[] = [];
      for (let i = 200; i >= 0; i--) year.push(capitalDayFixture(new Date(Date.parse(`${TODAY}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10), 20_000_000 + i * 1_000));
      const capital = capitalOf(year);
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
      await layCanvas();
      const names = () => within(screen.getByTestId("capital-periods")).getAllByRole("button").map((b) => b.props.accessibilityLabel as string);
      expect(names()).toEqual(["Неделя", "Месяц"]);
      expect(period("Месяц").props.accessibilityState.selected).toBe(true);
      expect(screen.queryByRole("button", { name: "3 мес" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Год" })).toBeNull();
      // And asks for no more than its month.
      expect(capital.mock.calls).toEqual([["2026-10-03", TODAY]]);
      expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("3 окт");
      await fireEvent.press(period("Неделя"));
      expect(names()).toEqual(["Неделя", "Месяц"]);
      expect(capital).toHaveBeenLastCalledWith("2026-10-26", TODAY);
    });

    it("asks for the week and draws it from the rows already here while the answer is on its way", async () => {
      let release: (dto: CapitalDto) => void = noop;
      const first = capitalOf(history());
      const capital = jest.fn((from: string, to: string) => (from === "2026-10-03" ? first(from, to) : new Promise<CapitalDto>((done) => (release = done))));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
      await layCanvas();
      await fireEvent.press(period("Неделя"));
      expect(period("Неделя").props.accessibilityState.selected).toBe(true);
      expect(capital).toHaveBeenLastCalledWith("2026-10-26", TODAY);
      // Still the capital, from the month's rows: no skeleton and not the old screen.
      expect(screen.queryByTestId("today-skeleton")).toBeNull();
      expect(screen.getByTestId("capital-total")).toHaveTextContent("212\u00A0400\u00A0₴");
      expect(screen.getByTestId("capital-change")).toHaveTextContent("−3\u00A0100\u00A0₴ за неделю");
      expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("26 окт");
      expect(line()).toBe("days:2 runs:own2 selected:null");
      await act(async () => release({ days: [capitalDayFixture("2026-10-26", 21_000_000), capitalDayFixture("2026-10-30", 21_100_000), capitalDayFixture(TODAY, 21_240_000)] }));
      await waitFor(() => expect(screen.getByTestId("capital-change")).toHaveTextContent("+2\u00A0400\u00A0₴ за неделю"));
      expect(line()).toBe("days:3 runs:own3 selected:null");
    });

    it("a period whose request fails leaves the screen on the rows it had", async () => {
      const first = capitalOf(history());
      const capital = jest.fn(async (from: string, to: string) => {
        if (from !== "2026-10-03") throw new ApiError(500);
        return first(from, to);
      });
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
      await screen.findByTestId("capital-head");
      await fireEvent.press(period("Неделя"));
      await waitFor(() => expect(capital).toHaveBeenCalledWith("2026-10-26", TODAY));
      await act(async () => undefined);
      expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги");
      expect(screen.getByTestId("capital-total")).toHaveTextContent("212\u00A0400\u00A0₴");
      expect(screen.queryByText("Сегодня можно")).toBeNull();
    });
  });

  describe("the rows", () => {
    it("the mockup's numbers: 16 000 ₴ free over 8 days leaves a reserve of 0 ₴, and the row still says 16 000 ₴; its sheet keeps its own figure", async () => {
      const state: DailyStateDto = { ...todayFixture().state, daysLeft: 8, free: 1_600_000, dailyLimit: 200_000, leftToday: 200_000, level: 1 };
      const runway = { ...todayFixture().runway!, reserve: 0, events: [] };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state, runway, upcoming: [] })), capital: capitalOf(history()) }));
      expect(await screen.findByRole("button", { name: "Свободно до дохода: 16\u00A0000\u00A0₴. До 7 ноя · платежи учтены" })).toBeTruthy();
      expect(colorOf(screen.getByTestId("capital-row-value-until"))).toBe(color.fg.default);
      await fireEvent.press(screen.getByTestId("capital-row-until"));
      // The sheet says what is left by the income if the limit is held, in its own exact words.
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByLabelText("До дохода 8 дней. К доходу 7 ноя останется 0\u00A0₴.")).toBeTruthy();
      expect(sheet.getByText("Сегодня можно 2\u00A0000\u00A0₴, из 2\u00A0000\u00A0₴ на день")).toBeTruthy();
    });

    it("a little over the limit today is not a shortage: the reserve is below zero, the row is not sand", async () => {
      const state: DailyStateDto = { ...todayFixture().state, free: 1_550_000 };
      const runway = { ...todayFixture().runway!, reserve: -50_000 };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state, runway })), capital: capitalOf(history()) }));
      expect(await screen.findByText("Свободно до дохода")).toBeTruthy();
      expect(screen.getByTestId("capital-row-value-until")).toHaveTextContent("15\u00A0500\u00A0₴");
      expect(colorOf(screen.getByTestId("capital-row-value-until"))).toBe(color.fg.default);
      expect(screen.queryByText(/Не хватает/)).toBeNull();
    });

    it("the nearest payment is said by its day: tomorrow, today", async () => {
      const due = (dueOn: string) => {
        const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn, kind: "obligation", currency: "UAH" }];
        const runway = { ...todayFixture().runway!, events: [{ id: "1", date: dueOn, name: "Квартплата", amount: 1_700_000 }] };
        return fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })), capital: capitalOf(history()) });
      };
      const tomorrow = await renderWith(<Today onOpenActivity={noop} />, due("2026-11-03"));
      expect(await screen.findByTestId("capital-row-note-payments")).toHaveTextContent("Ближайший — завтра");
      await tomorrow.unmount();
      await renderWith(<Today onOpenActivity={noop} />, due(TODAY));
      expect(await screen.findByTestId("capital-row-note-payments")).toHaveTextContent("Ближайший — сегодня");
    });

    it("no runway (an older «Сегодня»): no row about the payments; the first row stays, and its sheet is the limit's row alone", async () => {
      const old = todayFixture();
      delete old.runway;
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => old), capital: capitalOf(history()) }));
      await screen.findByTestId("capital-row-month");
      expect(rowKeys()).toEqual(["capital-row-until", "capital-row-month"]);
      expect(screen.getByTestId("capital-row-note-until")).toHaveTextContent("Платежи учтены");
      await fireEvent.press(screen.getByTestId("capital-row-until"));
      expect(await screen.findByTestId("limit-row")).toBeTruthy();
      expect(screen.queryByTestId("until-income")).toBeNull();
    });

    it("first days, nothing planned and nothing spent: the figure and the chart, and only the first row", async () => {
      const runway = { ...todayFixture().runway!, events: [] };
      const api = fakeApi({
        today: jest.fn(async () => todayFixture({ upcoming: [], runway })),
        insights: jest.fn(async () => insightsFixture({ spent: 0, categories: [] })),
        capital: capitalOf([capitalDayFixture(TODAY, 0)]),
      });
      await renderWith(<Today onOpenActivity={noop} />, api);
      expect(await screen.findByTestId("capital-total")).toHaveTextContent("0\u00A0₴");
      await waitFor(() => expect(api.insights).toHaveBeenCalled());
      await act(async () => undefined);
      expect(rowKeys()).toEqual(["capital-row-until"]);
    });
  });

  describe("the shortage", () => {
    const short = () => todayFixture({ state: bridge(true), runway: shortRunway() });

    it("the first row says what is missing, in sand; nothing on the screen is red", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => short()), capital: capitalOf(history()) }));
      const row = await screen.findByRole("button", { name: "Не хватает до дохода: 11\u00A0970\u00A0₴. До 7 ноя · платежи учтены" });
      expect(within(row).getByText("Не хватает до дохода")).toBeTruthy();
      expect(colorOf(screen.getByTestId("capital-row-value-until"))).toBe(color.limit.low);
      expect(screen.queryByText("Свободно до дохода")).toBeNull();
      expect(screen.queryByText(/−11 970 ₴/)).toBeNull();
    });

    it("the row opens the «До дохода» section as it is: «не хватит к доходу», the plan's row, and the day's limit", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => short()), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("До дохода")).toBeTruthy();
      expect(sheet.getByTestId("until-income")).toBeTruthy();
      expect(sheet.getByText("не хватит к доходу, 7 ноя")).toBeTruthy();
      expect(sheet.getByRole("button", { name: "План до дохода: 450\u00A0₴ в день" })).toBeTruthy();
      expect(sheet.getByText("Сегодня можно 450\u00A0₴, из 450\u00A0₴ на день")).toBeTruthy();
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

  describe("the transition to the nearest payments", () => {
    it("«Платежи до дохода» opens the nearest payments in a sheet: each with its day and amount, and «Оплачено» one touch away", async () => {
      const onOpenPlan = jest.fn();
      await renderWith(<Today onOpenActivity={noop} onOpenPlan={onOpenPlan} />, fakeApi({ capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-payments"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("Платежи до дохода")).toBeTruthy();
      const section = within(sheet.getByTestId("payments-section"));
      expect(section.getByText("6 ноя")).toBeTruthy();
      expect(section.getByText("Квартплата")).toBeTruthy();
      // The row does not leave the screen by itself.
      expect(onOpenPlan).not.toHaveBeenCalled();
      await fireEvent.press(section.getByRole("button", { name: /Квартплата.*отметить оплату/ }));
      await waitFor(() => expect(screen.queryByTestId("payments-section")).toBeNull());
      // «Оплачено» for that payment, in the sheet's place: its name as the title, the amount and the day under it.
      expect(await screen.findByText(/^17 000 ₴ · /)).toBeTruthy();
      expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    });

    it("with more payments than the sheet lists, «Ещё N» leads on to «Впереди», and the sheet closes", async () => {
      const names = ["Квартплата", "Интернет", "Телефон", "Страховка", "Спортзал"];
      const upcoming = names.map((name, i) => ({ id: String(i + 1), name, amount: 100_000 * (i + 1), dueOn: `2026-11-0${i + 3}`, kind: "obligation", currency: "UAH" }));
      const runway = { ...todayFixture().runway!, events: upcoming.map((p) => ({ id: p.id, date: p.dueOn, name: p.name, amount: p.amount })) };
      const onOpenPlan = jest.fn();
      await renderWith(<Today onOpenActivity={noop} onOpenPlan={onOpenPlan} />, fakeApi({ today: jest.fn(async () => todayFixture({ upcoming, runway })), capital: capitalOf(history()) }));
      expect(await screen.findByTestId("capital-row-note-payments")).toHaveTextContent("Ближайший — завтра");
      expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("15\u00A0000\u00A0₴");
      await fireEvent.press(screen.getByTestId("capital-row-payments"));
      const section = within(await screen.findByTestId("payments-section"));
      const more = section.getByRole("button", { name: "Ещё 2 · 9\u00A0000\u00A0₴" });
      expect(more.props.accessibilityHint).toBe("Открывает «Впереди»");
      await fireEvent.press(more);
      expect(onOpenPlan).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByTestId("payments-section")).toBeNull());
    });

    it("the screen takes no other way out for the row: `onOpenPayments` is gone", async () => {
      const stray = jest.fn();
      await renderWith(<Today onOpenActivity={noop} {...({ onOpenPayments: stray } as object)} />, fakeApi({ capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-payments"));
      expect(await screen.findByTestId("payments-section")).toBeTruthy();
      expect(stray).not.toHaveBeenCalled();
    });

    it("several payments due today: the line of action opens the same sheet", async () => {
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
      await fireEvent.press(await screen.findByText("Сегодня 2 платежа: 17\u00A0300\u00A0₴"));
      expect(await screen.findByTestId("payments-section")).toBeTruthy();
    });
  });

  describe("no income date (ЯВ20б, the owner's Б1)", () => {
    const LINE = "Добавьте, когда обычно приходит доход, — появится, сколько останется к доходу.";
    /** An income «Без расписания»: 5 000 ₴ on the card, the limit spread over 30 days, under zero on the 25th. */
    const noDate = () =>
      todayFixture({
        state: { ...todayFixture().state, needsIncomeDate: true, free: 500_000, dailyLimit: 45_000, leftToday: 45_000 },
        runway: { ...todayFixture().runway!, incomeOn: null, endOn: "2026-12-02", reserve: -850_000, zeroOn: "2026-11-25" },
      });
    const undated = {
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
    };

    it("the screen is as it was; the row's sheet holds the line instead of the head and the chart, and the day's limit under it", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => noDate()), capital: capitalOf(history()) }));
      const row = await screen.findByTestId("capital-row-until");
      const label = row.props.accessibilityLabel as string;
      expect(screen.queryByText(LINE)).toBeNull();
      await fireEvent.press(row);
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("До дохода")).toBeTruthy();
      expect(sheet.getByRole("button", { name: LINE })).toBeTruthy();
      expect(sheet.queryByTestId("runway-chart", HIDDEN)).toBeNull();
      expect(sheet.queryByTestId("panel-figure")).toBeNull();
      expect(sheet.queryByText(/30 дней|Не хватит|Останется/, HIDDEN)).toBeNull();
      expect(sheet.queryByText("8\u00A0500\u00A0₴", HIDDEN)).toBeNull();
      expect(sheet.getByTestId("limit-row")).toHaveTextContent("Сегодня можно 450\u00A0₴, из 450\u00A0₴ на день");
      // The line stands above the limit's row.
      const order = drawnOrder();
      expect(order.indexOf(LINE)).toBeLessThan(order.indexOf("limit-row"));
      // The row on the screen itself did not change.
      expect(screen.getByTestId("capital-row-until").props.accessibilityLabel).toBe(label);
    });

    it("the line closes the sheet and opens the income with no schedule; with no income at all, «Новый доход»", async () => {
      for (const [incomes, title] of [[[undated], "Основная работа"], [[], "Новый доход"]] as const) {
        const api = fakeApi({ today: jest.fn(async () => noDate()), capital: capitalOf(history()), expectedIncomes: jest.fn(async () => [...incomes]) });
        const { unmount } = await renderWith(<Today onOpenActivity={noop} />, api);
        await fireEvent.press(await screen.findByTestId("capital-row-until"));
        await fireEvent.press(await screen.findByRole("button", { name: LINE }));
        expect(await screen.findByText(title)).toBeTruthy();
        expect(screen.getByRole("button", { name: "Сохранить доход" })).toBeTruthy();
        await waitFor(() => expect(screen.queryByTestId("limit-row")).toBeNull());
        expect(screen.queryByText(LINE)).toBeNull();
        await unmount();
      }
    });
  });

  describe("the other rows' sheets", () => {
    it("«Свободно до дохода»: the figure with its caption, the chart, and the day's limit in the arc's own words, which leads to how it is counted", async () => {
      const parts: NonNullable<DailyStateDto["parts"]> = { own: 2_370_000, taxReserve: 170_000, obligationsDue: 1_700_000, goalDue: 0, borrowed: 0, free: 500_000, daysLeft: 5, share: 100_000, rule: "share", dailyLimit: 100_000 };
      const state: DailyStateDto = { ...todayFixture().state, daysLeft: 5, parts };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("останется к доходу, 7 ноя")).toBeTruthy();
      expect(sheet.getByTestId("runway-chart")).toBeTruthy();
      const row = sheet.getByTestId("limit-row");
      expect(row).toHaveTextContent("Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день");
      expect(row.props.accessibilityLabel).toBe("Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день");
      // The server explains the limit: «Как посчитан лимит» takes this sheet's place, and leads on to the calendar.
      expect(row.props.accessibilityHint).toBe("Открывает расчёт лимита");
      await fireEvent.press(row);
      expect(await screen.findByText("Как посчитан лимит")).toBeTruthy();
      expect(screen.queryByTestId("until-income")).toBeNull();
    });

    it("the limit and the calendar have a way from the screen on every day: with no explanation of the limit, and with no limit at all, the row opens the calendar", async () => {
      // An older server does not explain the limit.
      const view = await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ streak: 3 })), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const row = await screen.findByTestId("limit-row");
      expect(row).toHaveTextContent("Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день");
      expect(row.props.accessibilityHint).toBe("Открывает календарь. Серия: 3 дня в лимите");
      await fireEvent.press(row);
      expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
      await view.unmount();

      // A day with no limit: why there is none and what was spent, as the arc said; the calendar is one touch away.
      const parts: NonNullable<DailyStateDto["parts"]> = { own: 0, taxReserve: 0, obligationsDue: 0, goalDue: 0, borrowed: 0, free: 0, daysLeft: 5, share: 0, rule: "floor", dailyLimit: 0 };
      const state: DailyStateDto = { ...todayFixture().state, dailyLimit: 0, leftToday: -25_000, level: 0, parts };
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => todayFixture({ state })), capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-row-until"));
      const none = await screen.findByTestId("limit-row");
      expect(within(none).getByText("Сегодня можно 0\u00A0₴. До дохода дневного лимита нет.")).toBeTruthy();
      expect(within(none).getByText("Потрачено 250\u00A0₴")).toBeTruthy();
      expect(none.props.accessibilityHint).toBe("Открывает календарь");
      await fireEvent.press(none);
      expect(await screen.findByText("Октябрь – ноябрь 2026")).toBeTruthy();
    });

    it("«Потрачено в этом месяце»: the month's section, which leads to «Итоги»", async () => {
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

  describe("«Из чего состоит»", () => {
    it("the figure opens the server's parts that are not zero, the loans with a minus, the credit as a quiet reference, and the server's total named as after the debts", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      await fireEvent.press(await screen.findByTestId("capital-head"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("Из чего состоит")).toBeTruthy();
      // The figure is the day's own: no date under the title.
      expect(sheet.queryByText(/^на /)).toBeNull();
      const parts = within(sheet.getByTestId("capital-parts"));
      expect(parts.getByLabelText("Карты: −10\u00A0000\u00A0₴, в том числе долг по кредитке 10\u00A0000\u00A0₴")).toBeTruthy();
      expect(parts.getByLabelText("ФОП: 62\u00A0400\u00A0₴")).toBeTruthy();
      expect(parts.getByLabelText("Binance: 40\u00A0000\u00A0₴")).toBeTruthy();
      expect(parts.getByLabelText("Наличные: 20\u00A0000\u00A0₴")).toBeTruthy();
      expect(parts.getByLabelText("Отложено: 105\u00A0000\u00A0₴")).toBeTruthy();
      expect(parts.getByLabelText("Займы: −5\u00A0000\u00A0₴")).toBeTruthy();
      expect(parts.getByLabelText("Итого с учётом долгов: 212\u00A0400\u00A0₴")).toBeTruthy();
      expect(parts.getByText("в том числе долг по кредитке 10\u00A0000\u00A0₴")).toBeTruthy();
    });

    it("parts that are zero are not listed", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf([capitalDayFixture(TODAY, 500_000)]) }));
      await fireEvent.press(await screen.findByTestId("capital-head"));
      const parts = within(await screen.findByTestId("capital-parts"));
      expect(parts.getByLabelText("Карты: 5\u00A0000\u00A0₴")).toBeTruthy();
      for (const gone of ["ФОП", "Binance", "Наличные", "Отложено", "Займы"]) expect(parts.queryByText(gone)).toBeNull();
      expect(parts.queryByText(/долг по кредитке/)).toBeNull();
    });
  });

  describe("no fresh snapshot: the last known sum, with its own date", () => {
    /** «Сегодня» of 2 November is on the screen; the next answer is for 3 November, and the capital for that day is `answer`'s. */
    const nextDay = async (answer: () => Promise<CapitalDto | null>) => {
      const first = capitalOf(history());
      const capital = jest.fn((from: string, to: string) => (to === TODAY ? first(from, to) : answer()));
      const today = jest.fn(async () => todayFixture());
      const api = fakeApi({ today, capital });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await screen.findByTestId("capital-head");
      expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги");
      today.mockResolvedValue(todayFixture({ date: "2026-11-03" }));
      await act(async () => screen.getByTestId("today-scroll").props.refreshControl.props.onRefresh());
      await waitFor(() => expect(capital).toHaveBeenCalledWith("2026-10-04", "2026-11-03"));
      return api;
    };
    const pull = () => act(async () => screen.getByTestId("today-scroll").props.refreshControl.props.onRefresh());
    const hung = () => new Promise<never>(() => undefined);

    it("the new day's capital is still on its way: the last sum stays, named «на 2 ноя», until the new one arrives", async () => {
      let release: (dto: CapitalDto) => void = noop;
      await nextDay(() => new Promise<CapitalDto>((done) => (release = done)));
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
      // The change is of the span that ends on that date: 3 October – 2 November, both rows known.
      expect(screen.getByTestId("capital-change")).toHaveTextContent("+8\u00A0200\u00A0₴ за месяц");
      expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("3 окт");
      expect(screen.getByRole("button", { name: "Настройки" })).toBeTruthy();
      await act(async () => release({ days: [...history(), capitalDayFixture("2026-11-03", 21_500_000)] }));
      await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("215\u00A0000\u00A0₴"));
      expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги");
      expect(screen.getByTestId("capital-axis-to", HIDDEN)).toHaveTextContent("3 ноя");
    });

    it("the new day's request failed: the last sum stays under its date — not the old screen, and not as today's", async () => {
      await nextDay(() => Promise.reject(new ApiError(500)));
      await act(async () => undefined);
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
      expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toBe("Мои деньги с 3 окт по 2 ноя: было 204\u00A0200\u00A0₴, стало 212\u00A0400\u00A0₴.");
      // What it is made of is that day's too, and says so.
      await fireEvent.press(screen.getByTestId("capital-head"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("на 2 ноя")).toBeTruthy();
      expect(sheet.getByLabelText("Итого с учётом долгов: 212\u00A0400\u00A0₴")).toBeTruthy();
    });

    it("failed, then a pull whose request hangs, then another that fails: on every one of them the sum keeps its date", async () => {
      let answer: () => Promise<CapitalDto | null> = () => Promise.reject(new ApiError(500));
      const api = await nextDay(() => answer());
      await act(async () => undefined);
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
      const calls = api.capital.mock.calls.length;

      answer = hung;
      await pull();
      await waitFor(() => expect(api.capital.mock.calls.length).toBeGreaterThan(calls));
      expectDated("2 ноя", "212\u00A0400\u00A0₴");

      // Coming back to the app asks again; nothing changes what is said.
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
      });
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
      focusManager.setFocused(undefined);
    });

    it("the server answered and has no row for the new day yet: the latest row it has, under its date; a later pull changes nothing", async () => {
      const api = await nextDay(async () => ({ days: history().filter((d) => d.date >= "2026-10-04") }));
      await act(async () => undefined);
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
      // The span that ends on 2 November starts on 3 October; that row is known from the earlier answer.
      expect(screen.getByTestId("capital-change")).toHaveTextContent("+8\u00A0200\u00A0₴ за месяц");
      await pull();
      await waitFor(() => expect(api.today).toHaveBeenCalledTimes(3));
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
    });

    it("the first answer of all has no row for today: the latest it has, under its date", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history().slice(0, 4)) }));
      await screen.findByTestId("capital-head");
      expectDated("26 окт", "215\u00A0500\u00A0₴");
      // The span is the month that ends on 26 October; its first day has no row.
      expect(screen.getByTestId("capital-change")).toHaveTextContent("");
      expect(screen.getByTestId("capital-axis-from", HIDDEN)).toHaveTextContent("3 окт");
    });

    it("a cold start from the cache on a later day: yesterday's «Сегодня» and capital are drawn as they were, and once «Сегодня» names the new day the sum is dated", async () => {
      const client = makeClient();
      client.setQueryData(["today"], todayFixture());
      // As the cache stores it: the default period's rows, without their items.
      client.setQueryData(["capital", "2026-10-03", TODAY], { days: history().map((d) => ({ ...d, items: [] })) });
      let release: (dto: TodayDto) => void = noop;
      const today = jest.fn(() => new Promise<TodayDto>((done) => (release = done)));
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today, capital: jest.fn(hung) }), client);
      // Before any answer: the screen of the cached day, whole.
      expect(screen.getByTestId("capital-total")).toHaveTextContent("212\u00A0400\u00A0₴");
      expect(screen.getByTestId("capital-change")).toHaveTextContent("+8\u00A0200\u00A0₴ за месяц");
      expect(screen.queryByTestId("today-skeleton")).toBeNull();
      await act(async () => release(todayFixture({ date: "2026-11-03" })));
      await waitFor(() => expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги на 2 ноя"));
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
    });

    it("the device kept the capital of an earlier day than the «Сегодня» it kept: the sum is dated from the first frame", async () => {
      const client = makeClient();
      client.setQueryData(["today"], todayFixture({ date: "2026-11-03" }));
      client.setQueryData(["capital", "2026-10-03", TODAY], { days: history().map((d) => ({ ...d, items: [] })) });
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(hung), capital: jest.fn(hung) }), client);
      expectDated("2 ноя", "212\u00A0400\u00A0₴");
    });
  });

  describe("of two known totals of one day the one the server wrote later is shown, everywhere", () => {
    /** Today's row as the server wrote it at `time`, with `total`. */
    const todayAt = (total: number, time: string) => capitalDayFixture(TODAY, total, { writtenAt: `${TODAY}T${time}:00.000Z` });
    /**
     * The reviewer's sequence: «Месяц» with 212 400 ₴ → «Неделя» → money moves and a pull brings 200 000 ₴ → back to
     * «Месяц», whose own refetch is `month`'s second answer.
     */
    const backToMonth = async (month: () => Promise<CapitalDto | null>) => {
      const past = history().slice(0, 4);
      let fresh = false;
      let monthCalls = 0;
      const capital = jest.fn((from: string): Promise<CapitalDto | null> => {
        const days = [...past.filter((d) => d.date >= from), fresh ? todayAt(20_000_000, "12:30") : todayAt(21_240_000, "08:00")];
        if (from === "2026-10-03" && ++monthCalls > 1) return month();
        return Promise.resolve({ days });
      });
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital }));
      await layCanvas();
      expect(screen.getByTestId("capital-total")).toHaveTextContent("212\u00A0400\u00A0₴");
      await fireEvent.press(period("Неделя"));
      await waitFor(() => expect(capital).toHaveBeenCalledWith("2026-10-26", TODAY));
      fresh = true;
      await act(async () => screen.getByTestId("today-scroll").props.refreshControl.props.onRefresh());
      await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("200\u00A0000\u00A0₴"));
      await fireEvent.press(period("Месяц"));
      await waitFor(() => expect(monthCalls).toBe(2));
      await act(async () => undefined);
    };
    /** The head, the change, the chart's last day and «Из чего состоит» all say the later total. */
    const expectFresh = async () => {
      expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги");
      expect(screen.getByTestId("capital-total")).toHaveTextContent("200\u00A0000\u00A0₴");
      // 3 October was 204 200 ₴.
      expect(screen.getByTestId("capital-change")).toHaveTextContent("−4\u00A0200\u00A0₴ за месяц");
      expect(screen.getByTestId("capital-head").props.accessibilityLabel).toBe("Мои деньги 200\u00A0000\u00A0₴, −4\u00A0200\u00A0₴ за месяц");
      expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toBe("Мои деньги с 3 окт по 2 ноя: было 204\u00A0200\u00A0₴, стало 200\u00A0000\u00A0₴.");
      const canvas = screen.getByTestId("capital-canvas");
      await touch(canvas, "responderGrant", 400);
      expect(screen.getByTestId("capital-tip-date", HIDDEN)).toHaveTextContent("2 ноя");
      expect(screen.getByTestId("capital-tip-sum", HIDDEN)).toHaveTextContent("200\u00A0000\u00A0₴");
      await touch(canvas, "responderRelease");
      expect(line()).toBe("days:4 runs:own4 selected:null");
      expect(screen.queryByText(/212,400/, HIDDEN)).toBeNull();
      await fireEvent.press(screen.getByTestId("capital-head"));
      expect(within(await screen.findByTestId("capital-parts")).getByLabelText("Итого с учётом долгов: 200\u00A0000\u00A0₴")).toBeTruthy();
    };

    it("back on «Месяц» with its refetch hung: the head stays 200 000 ₴, not the month's older 212 400 ₴", async () => {
      await backToMonth(() => new Promise<never>(() => undefined));
      await expectFresh();
    });

    it("the same when that refetch fails", async () => {
      await backToMonth(() => Promise.reject(new ApiError(500)));
      await expectFresh();
    });
  });

  describe("a restored row as the figure itself (К2)", () => {
    const backfilled = () => [
      capitalDayFixture("2026-10-02", 20_000_000, { restored: true, carried: ["binance"] }),
      capitalDayFixture("2026-11-01", 21_000_000, { restored: true, carried: ["binance"], cards: 17_000_000, binance: 4_000_000 }),
    ];

    it("is marked as an estimate over the figure, aloud, and in «Из чего состоит»", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(backfilled()) }));
      expect(await screen.findByTestId("capital-title")).toHaveTextContent("Мои деньги на 1 ноя · оценка");
      expect(screen.getByTestId("capital-total")).toHaveTextContent("210\u00A0000\u00A0₴");
      // The month that ends on 1 November starts on 2 October, a day before the span asked for: no change is counted.
      expect(screen.getByTestId("capital-change")).toHaveTextContent("");
      expect(screen.getByTestId("capital-head").props.accessibilityLabel).toBe("Мои деньги на 1 ноя, оценка: 210\u00A0000\u00A0₴");
      await fireEvent.press(screen.getByTestId("capital-head"));
      const sheet = within(await screen.findByTestId("sheet-panel"));
      expect(sheet.getByText("на 1 ноя · оценка")).toBeTruthy();
    });

    it("a day of the server's own is not", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: capitalOf(history()) }));
      expect(await screen.findByTestId("capital-title")).toHaveTextContent("Мои деньги");
      expect(screen.queryByText(/оценка/, HIDDEN)).toBeNull();
    });
  });

  describe("the arc screen is the fallback only when no capital was ever received", () => {
    const old = async () => {
      expect(await screen.findByText("Сегодня можно")).toBeTruthy();
      expect(screen.getByTestId("limit-section")).toBeTruthy();
      expect(await screen.findByRole("tab", { name: "До дохода", selected: true })).toBeTruthy();
      expect(screen.getByTestId("until-income")).toBeTruthy();
      expect(screen.queryByTestId("capital-head")).toBeNull();
      expect(screen.queryByTestId("capital-chart")).toBeNull();
      expect(screen.queryByTestId("capital-periods")).toBeNull();
      expect(screen.queryByText(/Мои деньги/)).toBeNull();
    };

    it("an older server has no `GET /capital`", async () => {
      const api = fakeApi({ capital: jest.fn(async () => null) });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await old();
      expect(api.capital).toHaveBeenCalledTimes(1);
    });

    it("the first request failed and nothing is in memory or on the device", async () => {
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

    it("the server has no rows at all yet", async () => {
      await renderWith(<Today onOpenActivity={noop} />, fakeApi({ capital: jest.fn(async () => ({ days: [] })) }));
      await old();
    });

    it("the first answer is still on its way (a slow or hung request): the arc screen is drawn at once, never the skeleton, and gives way when the capital arrives", async () => {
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
  });

  it("a cold start with «Сегодня» and the capital both in the cache draws the capital screen at once, before any answer", async () => {
    const client = makeClient();
    client.setQueryData(["today"], todayFixture());
    client.setQueryData(["capital", "2026-10-03", TODAY], { days: history().map((d) => ({ ...d, items: [] })) });
    const hung = () => new Promise<never>(() => undefined);
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(hung), capital: jest.fn(hung) }), client);
    expect(screen.getByTestId("capital-title")).toHaveTextContent("Мои деньги");
    expect(screen.getByTestId("capital-total")).toHaveTextContent("212\u00A0400\u00A0₴");
    expect(screen.queryByTestId("today-skeleton")).toBeNull();
    await fireEvent.press(screen.getByTestId("capital-head"));
    expect(within(await screen.findByTestId("capital-parts")).getByLabelText("Итого с учётом долгов: 212\u00A0400\u00A0₴")).toBeTruthy();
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
    await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("213\u00A0000\u00A0₴"));
    expect(api.capital).toHaveBeenCalledTimes(2);
    expect(api.today).toHaveBeenCalledTimes(2);

    days[4] = capitalDayFixture(TODAY, 21_400_000);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(() => expect(screen.getByTestId("capital-total")).toHaveTextContent("214\u00A0000\u00A0₴"));
    expect(api.capital).toHaveBeenCalledTimes(3);
    focusManager.setFocused(undefined);
  });
});

describe("«Обзор» with «Скрыть суммы» (Н5)", () => {
  /** Any amount still written with its digits, the hidden texts of the chart included. */
  const digitsLeft = () => screen.queryAllByText(/\d(,\d+)? (₴|\$|€|тыс\.|млн)/, HIDDEN).map((t) => t.props.children);
  const note = { id: "bridge_over_plan:1", text: "Минус уже 12\u00A0000\u00A0₴, больше плана." };

  it("writes every amount as dots: the total, the change, the chart's scale and sentence, the rows and the notes", async () => {
    const fixture = todayFixture();
    const api = fakeApi({ capital: capitalOf(history()), today: jest.fn(async () => ({ ...fixture, badCases: [note] })) });
    await renderWith(<PrivacyProvider store={memoryStore({ [HIDE_AMOUNTS_KEY]: "1" })}><Today onOpenActivity={noop} /></PrivacyProvider>, api);
    await screen.findByTestId("capital-row-month");
    await layCanvas();
    expect(screen.getByTestId("capital-total")).toHaveTextContent("•••\u00A0₴");
    expect(screen.getByTestId("capital-change")).toHaveTextContent("•••\u00A0₴ за месяц");
    expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("•••\u00A0₴");
    expect(screen.getByTestId("capital-chart").props.accessibilityLabel).toBe("Мои деньги с 3 окт по 2 ноя: было •••\u00A0₴, стало •••\u00A0₴.");
    expect(screen.getByText("Минус уже •••\u00A0₴, больше плана.")).toBeTruthy();
    expect(digitsLeft()).toEqual([]);
  });

  it("hides them when switched in settings, the rows of the screen included, and shows them again", async () => {
    const fixture = todayFixture();
    const api = fakeApi({ capital: capitalOf(history()), today: jest.fn(async () => ({ ...fixture, badCases: [note] })) });
    await renderWith(<PrivacyProvider store={memoryStore()}><Today onOpenActivity={noop} /></PrivacyProvider>, api);
    await screen.findByTestId("capital-row-month");
    await layCanvas();
    expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("17\u00A0000\u00A0₴");
    const settings = async (on: boolean) => {
      await fireEvent.press(screen.getByRole("button", { name: "Настройки" }));
      await fireEvent(await screen.findByRole("switch", { name: "Скрыть суммы" }), "valueChange", on);
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByRole("switch", { name: "Скрыть суммы" })).toBeNull());
    };
    await settings(true);
    expect(screen.getByTestId("capital-total")).toHaveTextContent("•••\u00A0₴");
    expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("•••\u00A0₴");
    expect(screen.getByRole("button", { name: "Свободно до дохода: •••\u00A0₴. До 7 ноя · платежи учтены" })).toBeTruthy();
    expect(digitsLeft()).toEqual([]);
    await settings(false);
    expect(screen.getByTestId("capital-row-value-payments")).toHaveTextContent("17\u00A0000\u00A0₴");
    expect(screen.getByText("Минус уже 12\u00A0000\u00A0₴, больше плана.")).toBeTruthy();
  });
});
