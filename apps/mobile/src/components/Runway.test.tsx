import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { Dimensions, StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import type { RunwayDto } from "@hale/contracts";
import { watchMotion } from "../testing";
import { Runway } from "./Runway";
import { CHART_TEXT_MAX } from "../runwayChart";

const run = (over: Partial<RunwayDto> = {}): RunwayDto => ({
  endOn: "2026-11-15",
  incomeOn: "2026-11-15",
  reserve: 310_000,
  zeroOn: null,
  points: [
    { date: "2026-11-11", balance: 1_350_000 },
    { date: "2026-11-12", balance: 1_226_000 },
    { date: "2026-11-13", balance: 1_026_000 },
    { date: "2026-11-14", balance: 526_000 },
    { date: "2026-11-15", balance: 310_000 },
  ],
  events: [{ id: "7", date: "2026-11-13", name: "Квартплата", amount: 300_000 }],
  ...over,
});

/** The same days, short of money: the line goes below zero on the 14th. */
const shortRun = () =>
  run({
    reserve: -240_000,
    zeroOn: "2026-11-14",
    points: [
      { date: "2026-11-11", balance: 800_000 },
      { date: "2026-11-12", balance: 676_000 },
      { date: "2026-11-13", balance: 476_000 },
      { date: "2026-11-14", balance: -24_000 },
      { date: "2026-11-15", balance: -240_000 },
    ],
  });

/** A finger on the chart at `x` (and `y` down from where the touches start): the chart is at the page's left edge. */
const touch = (x: number, type: "responderGrant" | "responderMove" = "responderGrant", y = 0) =>
  fireEvent(screen.getByTestId("runway-chart"), type, { nativeEvent: { locationX: x, pageX: x, pageY: y } });
/** Whether the chart lets the page take the touch now (the page asks when it wants to scroll). */
const yields = () => screen.getByTestId("runway-chart").props.onResponderTerminationRequest() as boolean;
const giveUp = () => fireEvent(screen.getByTestId("runway-chart"), "responderTerminate");
const HIDDEN = { includeHiddenElements: true };
const measure = () => fireEvent(screen.getByTestId("runway-chart"), "layout", { nativeEvent: { layout: { width: 400, height: 112 } } });
/** The system's text size (Settings → Display → Text Size): 1 is the usual one; jest starts at 2. */
const textSize = (fontScale: number) => act(() => Dimensions.set({ window: { ...Dimensions.get("window"), fontScale }, screen: Dimensions.get("screen") }));
const JEST_FONT_SCALE = Dimensions.get("window").fontScale;

describe("Runway", () => {
  // The places of the labels below are worked out at the usual text size; jest's own is twice that (Н6).
  beforeEach(() => textSize(1));
  afterEach(() => textSize(JEST_FONT_SCALE));

  it("names the reserve to the income with one figure and marks only the ends of the axis", async () => {
    await render(<Runway runway={run()} today="2026-11-11" />);
    expect(screen.getByText("Останется к доходу")).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByText("3\u00A0100\u00A0₴").props.style).color).toBe(tokens.color.fg.default);
    expect(screen.getByText("сегодня")).toBeTruthy();
    expect(screen.getByText("15 ноя · доход")).toBeTruthy();
    // No list of dates under the graph: they come by touch.
    expect(screen.queryByText(/12 ноя/)).toBeNull();
    expect(screen.queryByText(/14 ноя/)).toBeNull();
  });

  it("leaves its reserve to the screen when asked (ЯМ1): the chart and the axis stay", async () => {
    await render(<Runway runway={run()} today="2026-11-11" showHead={false} />);
    expect(screen.queryByText("Останется к доходу")).toBeNull();
    expect(screen.queryByText("3\u00A0100\u00A0₴")).toBeNull();
    expect(screen.getByTestId("runway-chart")).toBeTruthy();
    expect(screen.getByText("15 ноя · доход")).toBeTruthy();
  });

  describe("under the graph (ЧЛ6)", () => {
    const two = () =>
      run({
        events: [
          { id: "9", date: "2026-11-14", name: "Интернет", amount: 40_000 },
          { id: "7", date: "2026-11-13", name: "Квартплата", amount: 300_000 },
          { id: "8", date: "2026-11-13", name: "Телефон", amount: 20_000 },
        ],
      });

    it("no «Ближайший платёж» row: the payments are listed by the «Платежи» section of the screen", async () => {
      await render(<Runway runway={two()} today="2026-11-11" onPay={jest.fn()} />);
      await measure();
      expect(screen.queryByText("Ближайший платёж")).toBeNull();
      // No payment is named in words under the graph, and nothing is there to press, while no day is touched.
      expect(screen.queryByText(/Квартплата/)).toBeNull();
      expect(screen.queryByText(/Интернет/)).toBeNull();
      expect(screen.queryByText(/Телефон/)).toBeNull();
      expect(screen.queryByText("3\u00A0000\u00A0₴")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("a payment standing on today is not named there either", async () => {
      await render(<Runway runway={run({ events: [{ id: "7", date: "2026-11-11", name: "Квартплата", amount: 300_000 }] })} today="2026-11-11" onPay={jest.fn()} />);
      await measure();
      expect(screen.queryByText(/Квартплата ·/)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("the touched day's note stands there, and nothing is left when the day is let go", async () => {
      await render(<Runway runway={run()} today="2026-11-11" onPay={jest.fn()} />);
      await measure();
      await touch(100);
      expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
      await touch(100);
      expect(screen.queryByText(/12 ноя/)).toBeNull();
      expect(screen.queryByText("Ближайший платёж")).toBeNull();
      expect(screen.queryByText(/Квартплата/)).toBeNull();
      // The touched day with a payment still offers to mark it paid.
      await touch(190);
      expect(screen.getByRole("button", { name: "Квартплата, 3\u00A0000\u00A0₴: отметить оплату" })).toBeTruthy();
    });
  });

  it("a shortfall is the same figure in sand, with the day the money ends", async () => {
    await render(<Runway runway={shortRun()} today="2026-11-11" />);
    // «Не хватит» carries the sign (ЯВ18б): the figure has no minus of its own.
    expect(screen.getByText("Не хватит к доходу")).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByText("2\u00A0400\u00A0₴").props.style).color).toBe(tokens.color.limit.low);
    expect(screen.queryByText(/−/)).toBeNull();
    await measure();
    expect(screen.getByText("ноль 14 ноя")).toBeTruthy();
  });

  it("without an income date it is the reserve for 30 days, and the axis ends on a plain date", async () => {
    await render(<Runway runway={run({ incomeOn: null })} today="2026-11-11" />);
    expect(screen.getByText("Останется через 30 дней")).toBeTruthy();
    expect(screen.getByText("15 ноя")).toBeTruthy();
    expect(screen.queryByText(/доход/)).toBeNull();
    expect(screen.getByLabelText(/^Останется через 30 дней 3 100 ₴\./)).toBeTruthy();
  });

  it("without an income date a shortfall is «Не хватит на 30 дней», said with no minus (ЯВ18б)", async () => {
    await render(<Runway runway={{ ...shortRun(), incomeOn: null }} today="2026-11-11" />);
    expect(screen.getByText("Не хватит на 30 дней")).toBeTruthy();
    expect(screen.getByText("2\u00A0400\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText(/^Не хватит на 30 дней 2 400 ₴\. Если держаться лимита, хватит до 14 ноя\./)).toBeTruthy();
  });

  it("a few kopecks under zero read «0 ₴», and that is not «не хватит» (ЯВ18б)", async () => {
    await render(<Runway runway={run({ reserve: -30 })} today="2026-11-11" />);
    expect(screen.getByText("Останется к доходу")).toBeTruthy();
    expect(screen.queryByText(/Не хватит/)).toBeNull();
  });

  it("a touch tells the nearest day: its date, the money and the payment of that day", async () => {
    await render(<Runway runway={run()} today="2026-11-11" />);
    await measure();
    await touch(190); // the days stand at 0, 100, 200, 300, 400
    expect(screen.getByText("13 ноя · 10\u00A0260\u00A0₴")).toBeTruthy();
    expect(screen.getByText("Квартплата −3\u00A0000\u00A0₴")).toBeTruthy();
    // Nothing to press unless the screen can mark a payment paid.
    expect(screen.queryByRole("button", { name: /Квартплата/ })).toBeNull();
    await touch(310, "responderMove");
    expect(screen.getByText("14 ноя · 5\u00A0260\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/Квартплата/)).toBeNull();
    await touch(5, "responderMove");
    expect(screen.getByText("Сегодня · 13\u00A0500\u00A0₴")).toBeTruthy();
    await touch(399, "responderMove");
    expect(screen.getByText("15 ноя · 3\u00A0100\u00A0₴")).toBeTruthy();
    expect(screen.getByText("день дохода")).toBeTruthy();
  });

  it("a second touch on the same day puts the note away", async () => {
    await render(<Runway runway={run()} today="2026-11-11" />);
    await measure();
    await touch(100);
    expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
    await touch(100);
    expect(screen.queryByText(/12 ноя/)).toBeNull();
  });

  describe("sharing the touch with the page", () => {
    it("a mostly vertical drag goes to the page and leaves no day chosen by it", async () => {
      await render(<Runway runway={run()} today="2026-11-11" />);
      await measure();
      await touch(100);
      expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
      await touch(104, "responderMove", 40);
      expect(yields()).toBe(true);
      // The touch turned into a scroll: the day it picked on the way down is put back.
      expect(screen.queryByText(/12 ноя/)).toBeNull();
      // Sideways moves later in the same scroll do not scrub.
      await touch(300, "responderMove", 60);
      expect(screen.queryByText(/14 ноя/)).toBeNull();
      await giveUp();
      // The day's note is «12 ноя · 1 200 ₴»; the axis ends in «15 ноя · доход» (ЧЛ5).
      expect(screen.queryByText(/ноя · [−\d]/)).toBeNull();
    });

    it("a scroll that starts on the chosen day does not put the day away", async () => {
      await render(<Runway runway={run()} today="2026-11-11" />);
      await measure();
      await touch(100);
      expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
      // A second touch on the same day would put the note away, but it becomes a pull.
      await touch(100);
      expect(screen.queryByText(/12 ноя/)).toBeNull();
      await touch(100, "responderMove", 50);
      await giveUp();
      expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
    });

    it("the page can take a touch that has not started scrubbing, and gets it whole", async () => {
      await render(<Runway runway={run()} today="2026-11-11" />);
      await measure();
      await touch(200);
      expect(yields()).toBe(true);
      // The page took it before any move (iOS starts its own scroll): nothing the touch did stays.
      await giveUp();
      expect(screen.queryByText(/13 ноя ·/)).toBeNull();
    });

    it("a mostly horizontal drag scrubs the days and keeps the touch from the page", async () => {
      await render(<Runway runway={run()} today="2026-11-11" />);
      await measure();
      await touch(100);
      await touch(300, "responderMove", 20);
      expect(screen.getByText("14 ноя · 5\u00A0260\u00A0₴")).toBeTruthy();
      expect(yields()).toBe(false);
      // Once scrubbing, the finger may wander up and down.
      await touch(200, "responderMove", 80);
      expect(screen.getByText("13 ноя · 10\u00A0260\u00A0₴")).toBeTruthy();
    });

    it("a finger's jitter on a tap does not move the day", async () => {
      await render(<Runway runway={run()} today="2026-11-11" />);
      await measure();
      await touch(148);
      expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
      await touch(153, "responderMove", 3); // 153 is nearer the 13th, but it is only jitter
      expect(screen.getByText("12 ноя · 12\u00A0260\u00A0₴")).toBeTruthy();
    });
  });

  it("the payment in the note opens how it was paid", async () => {
    const onPay = jest.fn();
    await render(<Runway runway={run()} today="2026-11-11" onPay={onPay} />);
    await measure();
    await touch(200);
    const row = screen.getByRole("button", { name: "Квартплата, 3\u00A0000\u00A0₴: отметить оплату" });
    expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(tokens.touchMin);
    await fireEvent.press(row);
    expect(onPay).toHaveBeenCalledWith("7");
  });

  it("says the whole picture in words for assistive tech", async () => {
    await render(<Runway runway={shortRun()} today="2026-11-11" />);
    expect(screen.getByLabelText("К доходу 15 ноя не хватит 2\u00A0400\u00A0₴. Если держаться лимита, хватит до 14 ноя. Платежи: Квартплата 13 ноя, 3\u00A0000\u00A0₴.")).toBeTruthy();
  });

  describe("the labels on the chart (ЧЛ5)", () => {
    const three = () =>
      run({
        events: [
          { id: "9", date: "2026-11-14", name: "Интернет", amount: 40_000 },
          { id: "7", date: "2026-11-13", name: "Квартплата", amount: 300_000 },
          { id: "8", date: "2026-11-12", name: "Телефон", amount: 20_000 },
        ],
      });

    it("names a payment by its point: the name and the amount with a minus, quiet and on one line", async () => {
      await render(<Runway runway={run()} today="2026-11-11" />);
      // Nothing is placed before the chart knows its width.
      expect(screen.queryByTestId("runway-label-7", HIDDEN)).toBeNull();
      await measure();
      const label = screen.getByTestId("runway-label-7", HIDDEN);
      const name = within(label).getByText("Квартплата", HIDDEN);
      const amount = within(label).getByText("−3\u00A0000\u00A0₴", HIDDEN);
      expect(name.props.numberOfLines).toBe(1);
      expect(StyleSheet.flatten(name.props.style).color).toBe(tokens.color.fg.muted);
      expect(StyleSheet.flatten(amount.props.style).color).toBe(tokens.color.fg.muted);
      expect(StyleSheet.flatten(amount.props.style).fontVariant).toEqual(["tabular-nums"]);
      // Inside the chart, and never wider than its box: a long name is cut, the amount is not.
      const box = StyleSheet.flatten(label.props.style);
      expect(box.position).toBe("absolute");
      expect(box.maxWidth).toBeGreaterThan(0);
      expect(box.maxWidth).toBeLessThanOrEqual(400);
      expect(StyleSheet.flatten(name.props.style).flexShrink).toBe(1);
    });

    it("no more than the two largest payments are named", async () => {
      await render(<Runway runway={three()} today="2026-11-11" />);
      await measure();
      expect(screen.getByTestId("runway-label-7", HIDDEN)).toBeTruthy();
      expect(screen.getByTestId("runway-label-9", HIDDEN)).toBeTruthy();
      expect(screen.queryByTestId("runway-label-8", HIDDEN)).toBeNull();
    });

    it("the end of the line says what is left by the income, in the text's own colour, at the right edge", async () => {
      await render(<Runway runway={run()} today="2026-11-11" showHead={false} />);
      await measure();
      const end = screen.getByTestId("runway-end", HIDDEN);
      expect(end.props.children).toBe("3\u00A0100\u00A0₴");
      const style = StyleSheet.flatten(end.props.style);
      expect(style.color).toBe(tokens.color.fg.default);
      expect(style.fontVariant).toEqual(["tabular-nums"]);
      expect(style.position).toBe("absolute");
      expect(style.textAlign).toBe("right");
    });

    it("below zero the sand «ноль» speaks alone: no figure at the end", async () => {
      await render(<Runway runway={shortRun()} today="2026-11-11" showHead={false} />);
      await measure();
      expect(screen.getByText("ноль 14 ноя", HIDDEN)).toBeTruthy();
      expect(screen.queryByTestId("runway-end", HIDDEN)).toBeNull();
      // The payment is still named.
      expect(screen.getByTestId("runway-label-7", HIDDEN)).toBeTruthy();
    });

    it("with no income date there is no figure at the end either, while the payment is still named", async () => {
      await render(<Runway runway={run({ incomeOn: null })} today="2026-11-11" />);
      await measure();
      expect(screen.getByTestId("runway-label-7", HIDDEN)).toBeTruthy();
      expect(screen.queryByTestId("runway-end", HIDDEN)).toBeNull();
    });

    it("an amount is never cut: the figure at the end has no width of its own, and labels grow with the system text only so far", async () => {
      for (const reserve of [0, 500, 50_000, 99_900, 310_000]) {
        const points = run().points.map((p, i, all) => (i === all.length - 1 ? { ...p, balance: reserve } : p));
        const { unmount } = await render(<Runway runway={run({ reserve, points })} today="2026-11-11" showHead={false} />);
        await measure();
        const end = screen.getByTestId("runway-end", HIDDEN);
        const style = StyleSheet.flatten(end.props.style);
        // Held by its right edge only: whatever the text really measures, it is drawn whole.
        expect(style.width).toBeUndefined();
        expect(style.maxWidth).toBeUndefined();
        expect(style.right).toBeGreaterThanOrEqual(0);
        expect(end.props.numberOfLines).toBeUndefined();
        expect(end.props.allowFontScaling).not.toBe(false);
        expect(end.props.maxFontSizeMultiplier).toBe(CHART_TEXT_MAX);
        await unmount();
      }
      await render(<Runway runway={run()} today="2026-11-11" />);
      await measure();
      const label = screen.getByTestId("runway-label-7", HIDDEN);
      const name = within(label).getByText("Квартплата", HIDDEN);
      const amount = within(label).getByText("−3\u00A0000\u00A0₴", HIDDEN);
      for (const text of [name, amount]) {
        expect(text.props.allowFontScaling).not.toBe(false);
        expect(text.props.maxFontSizeMultiplier).toBe(CHART_TEXT_MAX);
      }
      // Only the name gives way in a narrow box.
      expect(amount.props.numberOfLines).toBeUndefined();
      expect(StyleSheet.flatten(amount.props.style).flexShrink).toBe(0);
    });

    describe("with a larger system text (Н6)", () => {
      it("the labels' room is reckoned at the size they are drawn, up to the bound", async () => {
        const boxAt = async (fontScale: number) => {
          await textSize(fontScale);
          const { unmount } = await render(<Runway runway={run({ events: [{ id: "7", date: "2026-11-14", name: "Аренда", amount: 500_000 }] })} today="2026-11-11" />);
          await measure();
          const label = screen.queryByTestId("runway-label-7", HIDDEN);
          const box = label ? StyleSheet.flatten(label.props.style) : null;
          await unmount();
          return box ? { height: box.height as number, maxWidth: box.maxWidth as number } : null;
        };
        const usual = (await boxAt(1))!;
        const large = (await boxAt(1.2))!;
        const huge = (await boxAt(3.1))!;
        expect(large.height).toBeCloseTo(usual.height * 1.2);
        expect(large.maxWidth).toBeGreaterThan(usual.maxWidth);
        // Past the bound nothing grows further: the text does not either.
        expect(huge.height).toBeCloseTo(usual.height * CHART_TEXT_MAX);
      });

      it("the «ноль» label stands higher over the line by the height it grew", async () => {
        const topAt = async (fontScale: number) => {
          await textSize(fontScale);
          const { unmount } = await render(<Runway runway={shortRun()} today="2026-11-11" />);
          await measure();
          const top = StyleSheet.flatten(screen.getByText("ноль 14 ноя", HIDDEN).props.style).top as number;
          await unmount();
          return top;
        };
        const usual = await topAt(1);
        expect(await topAt(1.2)).toBeCloseTo(usual - 16 * 0.2);
        expect(await topAt(3.1)).toBeCloseTo(usual - 16 * (CHART_TEXT_MAX - 1));
      });

      it("the «ноль» label grows with the others and no further", async () => {
        await textSize(1);
        await render(<Runway runway={shortRun()} today="2026-11-11" />);
        await measure();
        expect(screen.getByText("ноль 14 ноя", HIDDEN).props.maxFontSizeMultiplier).toBe(CHART_TEXT_MAX);
      });
    });

    it("a short name in capitals gets the room it needs", async () => {
      // What these texts measure at 11 pt (San Francisco): the box must not be narrower, or the name is cut for nothing.
      for (const [name, amount, needs] of [["ЖКХ", 99_900, 65.1], ["WWW", 50_000, 71.1], ["ШЩЖЮМ", 888_888_800, 127.7]] as const) {
        const { unmount } = await render(<Runway runway={run({ events: [{ id: "7", date: "2026-11-12", name, amount }] })} today="2026-11-11" />);
        await measure();
        expect(StyleSheet.flatten(screen.getByTestId("runway-label-7", HIDDEN).props.style).maxWidth).toBeGreaterThanOrEqual(needs);
        await unmount();
      }
    });

    it("the labels take no touch and are not read one by one", async () => {
      await render(<Runway runway={run()} today="2026-11-11" showHead={false} />);
      await measure();
      const labels = screen.getByTestId("runway-labels", HIDDEN);
      expect(labels.props.pointerEvents).toBe("none");
      expect(labels.props.accessibilityElementsHidden).toBe(true);
      expect(labels.props.importantForAccessibility).toBe("no-hide-descendants");
      expect(screen.queryByText("Квартплата")).toBeNull();
      expect(screen.queryByText("3\u00A0100\u00A0₴")).toBeNull();
      // A touch on the label's own place still picks the day under it.
      await touch(200);
      expect(screen.getByText("13 ноя · 10\u00A0260\u00A0₴")).toBeTruthy();
      expect(screen.getByText("Квартплата −3\u00A0000\u00A0₴")).toBeTruthy();
    });

    it("without its head the chart itself says the whole picture in words", async () => {
      await render(<Runway runway={shortRun()} today="2026-11-11" showHead={false} />);
      expect(screen.getByLabelText("К доходу 15 ноя не хватит 2\u00A0400\u00A0₴. Если держаться лимита, хватит до 14 ноя. Платежи: Квартплата 13 ноя, 3\u00A0000\u00A0₴.")).toBeTruthy();
    });
  });

  describe("the quiet chart of «Сегодня» (Н1б)", () => {
    it("nothing is written on it or under it: no payment's label, no figure at the end, no axis", async () => {
      await render(<Runway runway={run()} today="2026-11-11" showHead={false} quiet />);
      await measure();
      expect(screen.getByTestId("runway-draw")).toBeTruthy();
      expect(screen.queryByTestId("runway-labels", HIDDEN)).toBeNull();
      expect(screen.queryByTestId("runway-label-7", HIDDEN)).toBeNull();
      expect(screen.queryByTestId("runway-end", HIDDEN)).toBeNull();
      expect(screen.queryByText("сегодня")).toBeNull();
      expect(screen.queryByText(/доход/)).toBeNull();
      expect(screen.queryByText(/./, HIDDEN)).toBeNull();
    });

    it("the sand «ноль» of a shortage stays, and the chart still says the whole picture in words", async () => {
      await render(<Runway runway={shortRun()} today="2026-11-11" showHead={false} quiet />);
      await measure();
      expect(StyleSheet.flatten(screen.getByText("ноль 14 ноя").props.style).color).toBe(tokens.color.limit.low);
      expect(screen.getByLabelText("К доходу 15 ноя не хватит 2\u00A0400\u00A0₴. Если держаться лимита, хватит до 14 ноя. Платежи: Квартплата 13 ноя, 3\u00A0000\u00A0₴.")).toBeTruthy();
    });

    it("a touched day still tells its note, and its payment still opens how it was paid", async () => {
      const onPay = jest.fn();
      await render(<Runway runway={run()} today="2026-11-11" showHead={false} quiet onPay={onPay} />);
      await measure();
      await touch(200);
      expect(screen.getByText("13 ноя · 10\u00A0260\u00A0₴")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Квартплата, 3\u00A0000\u00A0₴: отметить оплату" }));
      expect(onPay).toHaveBeenCalledWith("7");
    });

    it("with no income date it keeps its own head", async () => {
      await render(<Runway runway={run({ incomeOn: null })} today="2026-11-11" quiet />);
      expect(screen.getByText("Останется через 30 дней")).toBeTruthy();
      expect(screen.getByText("3\u00A0100\u00A0₴")).toBeTruthy();
      expect(screen.queryByText("15 ноя")).toBeNull();
    });
  });

  it("on the income's day there is nothing to draw: only the figure", async () => {
    await render(<Runway runway={run({ points: [{ date: "2026-11-11", balance: 310_000 }], events: [] })} today="2026-11-11" />);
    expect(screen.getByText("3\u00A0100\u00A0₴")).toBeTruthy();
    expect(screen.queryByTestId("runway-chart")).toBeNull();
    expect(screen.queryByText("сегодня")).toBeNull();
  });
});

describe("Runway, the entrance (ЧЛ8)", () => {
  beforeEach(() => textSize(1));
  afterEach(() => textSize(JEST_FONT_SCALE));

  const flatStyle = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
  const draw = () => screen.getByTestId("runway-draw");
  const shift = () => Number(JSON.stringify((flatStyle(draw()).transform as { translateX: unknown }[])[0]!.translateX));
  /** What is written on the chart stands in one layer over the line; its opacity is the layer's. */
  const over = () => screen.getByTestId("runway-draw-over", HIDDEN);
  const written = () => Number(JSON.stringify(flatStyle(over()).opacity));
  let motion: ReturnType<typeof watchMotion>;
  beforeEach(() => {
    motion = watchMotion();
  });
  afterEach(() => motion.restore());

  it("without an entrance key the line and what is written on it are simply there and nothing is animated", async () => {
    await render(<Runway runway={run()} today="2026-11-11" />);
    await measure();
    expect(shift()).toBe(0);
    expect(written()).toBe(1);
    // The window is the canvas's own size: it cuts nothing off the line.
    expect(flatStyle(draw())).toMatchObject({ width: 400, height: 112, overflow: "hidden" });
    expect(motion.asked()).toEqual([]);
  });

  it("with a key the line starts wholly covered and is drawn from the left over 1.4 s; what is written starts unseen", async () => {
    await render(<Runway runway={shortRun()} today="2026-11-11" entrance={1} />);
    await measure();
    expect(shift()).toBe(-400);
    expect(written()).toBe(0);
    expect(motion.asked()).toEqual([{ duration: 1400, delay: 0 }]);
    // The names by the points and the «ноль» label are in the layer that fades in, and take no touch.
    expect(within(over()).getByTestId("runway-label-7", HIDDEN)).toBeTruthy();
    expect(within(over()).getByText("ноль 14 ноя", HIDDEN)).toBeTruthy();
    expect(over().props.pointerEvents).toBe("none");
  });

  it("the chart takes a touch while the line draws itself, and a touch does not start it again", async () => {
    await render(<Runway runway={run()} today="2026-11-11" entrance={1} />);
    await measure();
    await touch(200);
    expect(screen.getByText("13 ноя · 10\u00A0260\u00A0₴")).toBeTruthy();
    expect(motion.asked()).toHaveLength(1);
  });
});
