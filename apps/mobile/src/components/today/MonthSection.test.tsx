import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { Animated, StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { monthSection } from "../../monthSection";
import { insightsFixture, passTime, watchMotion } from "../../testing";
import { MonthSection } from "./MonthSection";

// The section asks what to show once every time it is drawn: the mock counts how often that is (ЧЛ8а).
jest.mock("../../monthSection", () => {
  const real = jest.requireActual<typeof import("../../monthSection")>("../../monthSection");
  return { ...real, monthSection: jest.fn(real.monthSection) };
});

const { color } = tokens;
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const strip = (key: string) => screen.getByTestId(`month-strip-${key}`);
const KEYS = ["groceries", "cafe", "transport", "subscriptions", "rest"];
const LABEL = "Ноябрь. Потрачено 18\u00A0220\u00A0₴. Продукты, 8\u00A0800\u00A0₴. Кафе и рестораны, 3\u00A0200\u00A0₴.";

describe("MonthSection (ЧЛ7, Н1б)", () => {
  it("is not drawn while «Итоги» load, after a failed request, from an older server and in a month with no spending", async () => {
    const { rerender } = await render(<MonthSection insights={undefined} categories={null} />);
    expect(screen.queryByTestId("month-section")).toBeNull();
    await rerender(<MonthSection insights={null} categories={null} />);
    expect(screen.queryByTestId("month-section")).toBeNull();
    await rerender(<MonthSection insights={insightsFixture({ spent: 0, categories: [] })} categories={null} />);
    expect(screen.queryByTestId("month-section")).toBeNull();
    expect(screen.queryByText(/./)).toBeNull();
  });

  it("one figure — the month's sum, as «Итоги» show it — with the quiet «₴» and the caption «потрачено»; no card", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} />);
    const sum = screen.getByText("18\u00A0220\u00A0₴");
    expect(flat(sum)).toMatchObject({ color: color.fg.default, fontVariant: ["tabular-nums"] });
    expect(flat(within(sum).getByText("₴"))).toMatchObject({ color: color.fg.subtle });
    expect(flat(screen.getByText("потрачено")).color).toBe(color.fg.muted);
    // It follows the tab row at the screen's own gap; the tab above names the month.
    const section = flat(screen.getByTestId("month-section"));
    expect(section.marginTop).toBeUndefined();
    expect(section.backgroundColor).toBeUndefined();
    expect(section.borderWidth).toBeUndefined();
    expect(screen.queryByText("Ноябрь")).toBeNull();
  });

  it("no average per day, no comparison with the month before, no arrows and no hint line", async () => {
    // Below the month before, and «Кафе» well above it: neither is marked here.
    await render(<MonthSection insights={insightsFixture({ previousSpent: 1_918_000 })} categories={null} onOpenInsights={jest.fn()} />);
    expect(screen.queryByText(/в среднем/)).toBeNull();
    expect(screen.queryByText(/% к |как в /)).toBeNull();
    expect(screen.queryByTestId("month-pill")).toBeNull();
    expect(screen.queryByTestId(/^icon-arrow(Up|Down)$/)).toBeNull();
    expect(screen.queryByTestId("icon-chevron")).toBeNull();
    expect(screen.queryByText(/Нажмите/)).toBeNull();
    // Six texts and no more: the figure (with its sign inside), the caption, two names, two sums.
    expect(screen.getAllByText(/./).map((t) => t.props.children)).toEqual([expect.anything(), "потрачено", "Продукты", "8\u00A0800\u00A0₴", "Кафе и рестораны", "3\u00A0200\u00A0₴"]);
  });

  it("one bar of the four largest categories and «Остальное»: sage steps from bright to dark, widths by the sums", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} />);
    const amounts = [880_000, 320_000, 215_000, 164_000, 268_000];
    KEYS.forEach((key, i) => {
      expect(flat(strip(key))).toMatchObject({ flexGrow: amounts[i], backgroundColor: color.data.shares[i] });
      expect(flat(strip(key)).height).toBeLessThanOrEqual(12);
    });
    // «Возвраты» are below zero: not a share.
    expect(screen.queryByTestId("month-strip-refund")).toBeNull();
    expect(screen.getAllByTestId(/^month-strip-/)).toHaveLength(5);
  });

  it("the two largest shares are plain rows: a dot of the share's colour, the name, the amount", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} />);
    expect(screen.getAllByTestId(/^month-row-/)).toHaveLength(2);
    const names = ["Продукты", "Кафе и рестораны"];
    const sums = ["8\u00A0800\u00A0₴", "3\u00A0200\u00A0₴"];
    ["groceries", "cafe"].forEach((key, i) => {
      const row = within(screen.getByTestId(`month-row-${key}`));
      expect(row.getByText(names[i]!).props.numberOfLines).toBe(1);
      // The sum never gives way and is never cut.
      expect(flat(row.getByText(sums[i]!))).toMatchObject({ flexShrink: 0, fontVariant: ["tabular-nums"] });
      expect(flat(row.getByTestId(`month-dot-${key}`)).backgroundColor).toBe(color.data.shares[i]);
    });
    expect(screen.queryByText("Транспорт")).toBeNull();
    expect(screen.queryByText("Остальное")).toBeNull();
    // A hairline between the two, none above the first.
    expect(flat(screen.getByTestId("month-row-groceries")).borderTopWidth).toBeUndefined();
    expect(flat(screen.getByTestId("month-row-cafe")).borderTopWidth).toBe(StyleSheet.hairlineWidth);
  });

  it("a month with one category has one row", async () => {
    await render(<MonthSection insights={insightsFixture({ spent: 880_000, categories: [{ category: "groceries", spent: 880_000, previousSpent: 900_000, count: 12 }] })} categories={null} />);
    expect(screen.getAllByTestId(/^month-row-/)).toHaveLength(1);
    expect(screen.getAllByTestId(/^month-strip-/)).toHaveLength(1);
  });

  it("no share is chosen: nothing inside is a button, and a touch on a share or a name changes nothing", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} />);
    expect(screen.queryByRole("button")).toBeNull();
    const before = JSON.stringify(screen.toJSON());
    await fireEvent.press(strip("cafe"));
    await fireEvent.press(screen.getByText("Продукты"));
    expect(JSON.stringify(screen.toJSON())).toBe(before);
    for (const key of KEYS) expect(flat(strip(key)).opacity).toBeUndefined();
  });

  it("with a way to «Итоги» the whole panel is one button that opens them; without one it is plain, read as one", async () => {
    const onOpenInsights = jest.fn();
    const { rerender } = await render(<MonthSection insights={insightsFixture()} categories={null} onOpenInsights={onOpenInsights} />);
    const panel = screen.getByRole("button", { name: LABEL });
    expect(panel).toBe(screen.getByTestId("month-section"));
    expect(panel.props.accessibilityHint).toBe("Открывает итоги");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    // A touch anywhere in it — the figure, the bar, a row — is the one touch.
    await fireEvent.press(screen.getByText("18\u00A0220\u00A0₴"));
    await fireEvent.press(strip("rest"));
    await fireEvent.press(screen.getByText("Кафе и рестораны"));
    expect(onOpenInsights).toHaveBeenCalledTimes(3);
    await rerender(<MonthSection insights={insightsFixture()} categories={null} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByLabelText(LABEL)).toBe(screen.getByTestId("month-section"));
  });

  it("names a category as the owner's list names it", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={[{ key: "cafe", name: "Кофе" }] as never} />);
    expect(within(screen.getByTestId("month-row-cafe")).getByText("Кофе")).toBeTruthy();
  });

  it("no red and no sand anywhere", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} onOpenInsights={jest.fn()} />);
    const loud = [color.limit.over, color.status.danger, color.limit.low, color.money.expense, color.calendar.farOver];
    const texts = screen.getAllByText(/./);
    expect(texts.length).toBeGreaterThan(5);
    for (const t of texts) expect(loud).not.toContain(flat(t).color);
    for (const key of KEYS) expect(loud).not.toContain(flat(strip(key)).backgroundColor);
  });
});

describe("MonthSection, the entrance (ЧЛ8)", () => {
  const shift = (node: { props: { style?: unknown } }) => Number(JSON.stringify((flat(node).transform as { translateX: unknown }[])[0]!.translateX));
  const bar = () => screen.getByTestId("month-bar");
  let motion: ReturnType<typeof watchMotion>;
  beforeEach(() => {
    jest.useFakeTimers();
    motion = watchMotion();
  });
  afterEach(() => {
    motion.restore();
    jest.useRealTimers();
  });

  it("without an entrance key the sum and the bar are simply there and nothing is animated", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} />);
    expect(screen.queryByTestId("month-count")).toBeNull();
    expect(flat(screen.getByText("18\u00A0220\u00A0₴")).color).toBe(color.fg.default);
    expect(shift(bar())).toBe(0);
    expect(motion.asked()).toEqual([]);
    await passTime(2000);
    expect(screen.queryByTestId("month-count")).toBeNull();
  });

  it("with a key the sum counts up from zero over its own place for 0.9 s and ends as the sum itself", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} entrance={1} />);
    // The sum keeps its place from the first frame, with clear ink; the count is drawn over it and is not in the flow.
    expect(flat(screen.getByText("18\u00A0220\u00A0₴")).color).toBe("transparent");
    const count = () => screen.getByTestId("month-count");
    expect(count()).toHaveTextContent("0\u00A0₴");
    expect(flat(count())).toMatchObject({ position: "absolute", left: 0, top: 0, color: color.fg.default });
    expect(flat(count()).fontSize).toBe(flat(screen.getByText("18\u00A0220\u00A0₴")).fontSize);
    // VoiceOver has the sum itself all the while, never a figure on the way.
    expect(screen.getByLabelText(LABEL)).toBeTruthy();
    await passTime(450);
    // On the way: a whole figure below the sum, in the money's own format.
    expect(count()).toHaveTextContent(/^1\d \d{3} ₴$/);
    expect(screen.getByLabelText(LABEL)).toBeTruthy();
    await passTime(430);
    expect(screen.queryByTestId("month-count")).not.toBeNull();
    await passTime(40);
    expect(screen.queryByTestId("month-count")).toBeNull();
    expect(flat(screen.getByText("18\u00A0220\u00A0₴")).color).toBe(color.fg.default);
    expect(screen.getByLabelText(LABEL)).toBeTruthy();
  });

  it("while the sum counts only its figure is drawn again: not the section, its bar or the names (ЧЛ8а)", async () => {
    const interpolate = jest.spyOn(Animated.Value.prototype, "interpolate");
    const drawn = () => (monthSection as jest.Mock).mock.calls.length;
    await render(<MonthSection insights={insightsFixture()} categories={null} entrance={1} />);
    const before = { drawn: drawn(), nodes: interpolate.mock.calls.length };
    // The figure moves on with the frames...
    await passTime(300);
    expect(screen.getByTestId("month-count")).toHaveTextContent(/^1\d \d{3} ₴$/);
    await passTime(300);
    await passTime(400);
    expect(screen.queryByTestId("month-count")).toBeNull();
    // ...and on the way the section was not drawn once, and the bar built no new animated nodes.
    expect(drawn()).toBe(before.drawn);
    expect(interpolate.mock.calls.length).toBe(before.nodes);
    interpolate.mockRestore();
  });

  it("with a key the bar starts wholly covered and is uncovered from the left over a second; its shares keep their widths", async () => {
    await render(<MonthSection insights={insightsFixture()} categories={null} entrance={1} />);
    expect(flat(bar()).overflow).toBe("hidden");
    // The window is off by the screen's width, which the bar is never wider than.
    expect(shift(bar())).toBe(-750);
    expect(motion.asked()).toEqual([{ duration: 1000, delay: 0 }]);
    expect(KEYS.map((k) => flat(strip(k)).flexGrow)).toEqual([880_000, 320_000, 215_000, 164_000, 268_000]);
  });

  it("the panel opens «Итоги» while it plays", async () => {
    const onOpenInsights = jest.fn();
    await render(<MonthSection insights={insightsFixture()} categories={null} onOpenInsights={onOpenInsights} entrance={1} />);
    await fireEvent.press(screen.getByRole("button", { name: LABEL }));
    expect(onOpenInsights).toHaveBeenCalledTimes(1);
  });

  it("a section first drawn with no key (the month came on a background refetch) does not play", async () => {
    const { rerender } = await render(<MonthSection insights={undefined} categories={null} entrance={0} />);
    await rerender(<MonthSection insights={insightsFixture()} categories={null} entrance={0} />);
    expect(screen.queryByTestId("month-count")).toBeNull();
    expect(shift(bar())).toBe(0);
    expect(motion.asked()).toEqual([]);
  });
});
