import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import type { DailyStateDto } from "@hale/contracts";
import { LimitArc } from "../../metal";
import { ARC_HEIGHT, ARC_WIDTH } from "../../metal/arc";
import { passTime, todayFixture } from "../../testing";
import { LimitCard } from "./LimitCard";

// The arc is drawn every time the section is: the mock counts how often that is, and shows what it was given.
jest.mock("../../metal", () => {
  const { View } = require("react-native");
  return {
    LimitArc: jest.fn(({ level, state, entrance = 0 }: { level: number; state: string | null; entrance?: number }) => (
      <View testID="limit-visual" accessibilityHint={`arc:${state ?? "none"}:${level}`} accessibilityValue={{ text: `entrance:${entrance}` }} />
    )),
  };
});

const { color } = tokens;
const HIDDEN = { includeHiddenElements: true };
const noop = () => undefined;
const drawn = () => (LimitArc as unknown as jest.Mock).mock.calls.length;
const stateOf = (over: Partial<DailyStateDto> = {}): DailyStateDto => ({ ...todayFixture().state, ...over });
const arc = () => screen.getByTestId("limit-visual", HIDDEN).props.accessibilityHint as string;
const button = () => screen.getByRole("button", { name: /^Сегодня можно/ });
const flat = (node: { props: { style?: unknown } }) => (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, unknown>;
/** Every colour a text of the section is drawn with. */
const inks = () => screen.getAllByText(/./).map((t) => flat(t).color);
const RED = [color.limit.over, color.status.danger];

describe("LimitCard, the sum in the arc (Н1а)", () => {
  const show = (over: Partial<DailyStateDto> = {}, props: { streak?: number; onOpenCalendar?: () => void; onOpenParts?: () => void; entrance?: number } = {}) =>
    render(
      <LimitCard
        state={stateOf(over)}
        streak={props.streak ?? 0}
        onOpenCalendar={props.onOpenCalendar ?? noop}
        onOpenParts={props.onOpenParts}
        entrance={props.entrance}
      />,
    );

  it("an ordinary day: the heading and the amount inside the arc, and no other word", async () => {
    await show({}, { onOpenParts: noop });
    expect(screen.getByText("Сегодня можно")).toBeTruthy();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    // Nothing else is written: the heading and the figure (found here by the sign inside it).
    expect(screen.getAllByText(/./)).toHaveLength(2);
    expect(screen.queryByText(/потрачено/i)).toBeNull();
    expect(screen.queryByText("Как посчитано")).toBeNull();
    expect(arc()).toBe("arc:ok:0.72");
  });

  it("the heading and the amount stand centred in a box as large as the arc, the arc behind them", async () => {
    await show();
    const dial = screen.getByTestId("limit-dial", HIDDEN);
    expect(flat(dial)).toMatchObject({ width: ARC_WIDTH, minHeight: ARC_HEIGHT, alignItems: "center" });
    expect(flat(screen.getByText("Сегодня можно")).textAlign).toBe("center");
    expect(flat(screen.getByText("720\u00A0₴")).textAlign).toBe("center");
    // The arc is not a row of the column: it lies under the texts and takes no touch of its own.
    const box = screen.getByTestId("limit-arc", HIDDEN);
    expect(flat(box)).toMatchObject({ position: "absolute", top: 0, left: 0 });
    expect(box.props.pointerEvents).toBe("none");
    expect(box.props.accessibilityElementsHidden).toBe(true);
    expect(box.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(within(box).getByTestId("limit-visual", HIDDEN)).toBeTruthy();
  });

  it("the amount never leaves the arc: one line, made smaller when it is long", async () => {
    await show({ dailyLimit: 20_000_000, leftToday: 12_400_000, level: 0.62 });
    const figure = screen.getByText("124\u00A0000\u00A0₴");
    expect(figure.props.numberOfLines).toBe(1);
    expect(figure.props.adjustsFontSizeToFit).toBe(true);
    expect(Number(flat(figure).maxWidth)).toBeLessThan(ARC_WIDTH);
  });

  it("is one button for VoiceOver, with the amount in its name", async () => {
    await show({}, { onOpenParts: noop });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(button().props.accessibilityLabel).toBe("Сегодня можно 720\u00A0₴, из 1\u00A0000\u00A0₴ на день");
    expect(within(button()).getByText("720\u00A0₴")).toBeTruthy();
    expect(within(button()).getByTestId("limit-visual", HIDDEN)).toBeTruthy();
  });

  it("touching the sum opens «Как посчитано» when the screen gives it", async () => {
    const onOpenParts = jest.fn();
    const onOpenCalendar = jest.fn();
    await show({}, { onOpenParts, onOpenCalendar, streak: 5 });
    expect(button().props.accessibilityHint).toBe("Открывает расчёт лимита");
    await fireEvent.press(screen.getByText("720\u00A0₴"));
    expect(onOpenParts).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId("limit-dial", HIDDEN));
    expect(onOpenParts).toHaveBeenCalledTimes(2);
    expect(onOpenCalendar).not.toHaveBeenCalled();
  });

  it("with nothing to explain (an older server) it opens the calendar, and names the streak", async () => {
    const onOpenCalendar = jest.fn();
    await show({}, { onOpenCalendar, streak: 5 });
    expect(button().props.accessibilityHint).toBe("Открывает календарь. Серия: 5 дней в лимите");
    await fireEvent.press(screen.getByText("720\u00A0₴"));
    expect(onOpenCalendar).toHaveBeenCalledTimes(1);
  });

  it("with no streak the hint is the calendar alone", async () => {
    await show();
    expect(button().props.accessibilityHint).toBe("Открывает календарь");
  });

  it.each([
    ["nothing left", { dailyLimit: 95_000, leftToday: 0, level: 0 }],
    ["overspent", { dailyLimit: 95_000, leftToday: -60_100, level: 0.4 }],
  ])("%s: «0\u00A0₴», «завтра снова» under it, an empty arc with the spark of such a day, and no red word", async (_name, over) => {
    await show(over, { onOpenParts: noop });
    expect(screen.getByText("0\u00A0₴")).toBeTruthy();
    const line = screen.getByText("завтра снова 950\u00A0₴");
    expect(flat(line)).toMatchObject({ color: color.fg.subtle, textAlign: "center" });
    expect(within(button()).getByText("завтра снова 950\u00A0₴")).toBeTruthy();
    expect(button().props.accessibilityLabel).toBe("Сегодня можно 0\u00A0₴, завтра снова 950\u00A0₴");
    expect(arc()).toBe("arc:over:0");
    expect(screen.queryByText(/потрачено|−|больше/i)).toBeNull();
    for (const ink of inks()) expect(RED).not.toContain(ink);
  });

  it("the day the shortage came on: the note about the new limit under the amount, a sand spark", async () => {
    const onOpenParts = jest.fn();
    await show({ mode: "bridge", dailyLimit: 100_000, leftToday: 60_000, level: 0.6, shortageStart: { nextLimit: 45_000 } }, { onOpenParts });
    expect(screen.getByText("600\u00A0₴")).toBeTruthy();
    const note = screen.getByText("Новый лимит 450\u00A0₴ действует с завтра");
    expect(flat(note)).toMatchObject({ color: color.fg.subtle, textAlign: "center" });
    expect(Number(flat(note).maxWidth)).toBeLessThan(ARC_WIDTH);
    expect(button().props.accessibilityLabel).toBe("Сегодня можно 600\u00A0₴. Новый лимит 450\u00A0₴ действует с завтра");
    expect(arc()).toBe("arc:low:0.6");
    await fireEvent.press(note);
    expect(onOpenParts).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["normal", "До следующего дохода свободных денег нет."],
    ["bridge", "Лимит появится, когда вы подтвердите план."],
  ] as const)("no limit (%s): the track alone with no spark, the note under the arc, and the touch opens the calendar", async (mode, note) => {
    const onOpenParts = jest.fn();
    const onOpenCalendar = jest.fn();
    await show({ mode, dailyLimit: 0, leftToday: -60_100, level: 0 }, { onOpenParts, onOpenCalendar });
    expect(arc()).toBe("arc:none:0");
    expect(screen.getByText("0\u00A0₴")).toBeTruthy();
    expect(within(button()).getByText(note)).toBeTruthy();
    expect(within(button()).getByText("Потрачено 601\u00A0₴")).toBeTruthy();
    expect(button().props.accessibilityLabel).toBe(`Сегодня можно 0\u00A0₴. ${note}`);
    expect(button().props.accessibilityHint).toBe("Открывает календарь");
    await fireEvent.press(screen.getByText(note));
    expect(onOpenCalendar).toHaveBeenCalledTimes(1);
    expect(onOpenParts).not.toHaveBeenCalled();
    for (const ink of inks()) expect(RED).not.toContain(ink);
  });

  it("gives the arc the screen's entrance key", async () => {
    await show({}, { entrance: 3 });
    expect(screen.getByTestId("limit-visual", HIDDEN).props.accessibilityValue).toEqual({ text: "entrance:3" });
  });
});

describe("LimitCard, the counting figure (ЧЛ8а)", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("while the figure counts only the figure is drawn again, not the section around it", async () => {
    await render(<LimitCard state={todayFixture().state} streak={0} onOpenCalendar={noop} onOpenParts={noop} entrance={1} />);
    const count = () => screen.getByTestId("limit-count", HIDDEN);
    expect(count()).toHaveTextContent("0\u00A0₴");
    const before = drawn();
    expect(before).toBeGreaterThan(0);
    // The figure moves on with the frames...
    await passTime(300);
    expect(count()).toHaveTextContent(/^[1-9]\d{2} ₴$/);
    await passTime(300);
    await passTime(400);
    expect(screen.queryByTestId("limit-count", HIDDEN)).toBeNull();
    expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    // ...and the section was not drawn once on the way.
    expect(drawn()).toBe(before);
  });

  // The handler of «Как посчитано» comes and goes with the data (a background refetch brought or lost the limit's
  // parts): the touch then leads elsewhere, and the count must go on from where it was.
  describe.each([
    ["appears", undefined, noop],
    ["disappears", noop, undefined],
  ])("when «Как посчитано» %s while the entrance key is live", (_name, first, then) => {
    const card = (onOpenParts: (() => void) | undefined) => <LimitCard state={todayFixture().state} streak={0} onOpenCalendar={noop} onOpenParts={onOpenParts} entrance={1} />;
    const shown = () => Number(screen.getByTestId("limit-count", HIDDEN).props.children[0]);

    it("a count on its way goes on and does not start again from zero", async () => {
      const { rerender } = await render(card(first));
      await passTime(300);
      await passTime(300);
      const before = shown();
      expect(before).toBeGreaterThan(600);
      await rerender(card(then));
      expect(screen.getByRole("button").props.accessibilityHint).toBe(then !== undefined ? "Открывает расчёт лимита" : "Открывает календарь");
      expect(shown()).toBe(before);
      await passTime(200);
      expect(shown()).toBeGreaterThanOrEqual(before);
      await passTime(200);
      expect(screen.queryByTestId("limit-count", HIDDEN)).toBeNull();
    });

    it("a finished count is not played again", async () => {
      const { rerender } = await render(card(first));
      await passTime(500);
      await passTime(500);
      expect(screen.queryByTestId("limit-count", HIDDEN)).toBeNull();
      await rerender(card(then));
      expect(screen.queryByTestId("limit-count", HIDDEN)).toBeNull();
      await passTime(100);
      expect(screen.queryByTestId("limit-count", HIDDEN)).toBeNull();
      expect(screen.getByText("720\u00A0₴")).toBeTruthy();
    });
  });
});
