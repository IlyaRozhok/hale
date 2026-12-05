import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { TodayTabs } from "./TodayTabs";

const { color, touchMin } = tokens;
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const row = () => screen.getByTestId("today-tabs");
const THREE = [
  { key: "until", title: "До дохода" },
  { key: "payments", title: "Платежи" },
  { key: "month", title: "Декабрь" },
] as const;

describe("TodayTabs (Н1б)", () => {
  it("plain words in the order given, each a tab that says whether it is chosen", async () => {
    await render(<TodayTabs tabs={THREE} chosen="payments" onChoose={jest.fn()} />);
    // `tabbar` is the one tab role iOS gets a trait for. Whether VoiceOver then says "tab" and the place in the row
    // is not known: nobody has heard it on a device (Н1г).
    expect(row().props.accessibilityRole).toBe("tabbar");
    // Without this the native row is an empty leaf: React Native mounts the tabs beside it, not inside it.
    expect(row().props.collapsable).toBe(false);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.props.accessibilityLabel)).toEqual(["До дохода", "Платежи", "Декабрь"]);
    expect(tabs.map((t) => t.props.accessibilityState)).toEqual([{ selected: false }, { selected: true }, { selected: false }]);
    expect(screen.getByRole("tab", { name: "Платежи", selected: true })).toBeTruthy();
  });

  it("the chosen word is in the strong colour with a thin line under it; the others are muted with none", async () => {
    await render(<TodayTabs tabs={THREE} chosen="until" onChoose={jest.fn()} />);
    expect(flat(screen.getByText("До дохода")).color).toBe(color.fg.strong);
    expect(flat(screen.getByText("Платежи")).color).toBe(color.fg.muted);
    expect(flat(screen.getByText("Декабрь")).color).toBe(color.fg.muted);
    const line = flat(screen.getByTestId("today-tab-line-until"));
    expect(line.backgroundColor).toBe(color.fg.strong);
    expect(line.height).toBeLessThanOrEqual(2);
    expect(flat(screen.getByTestId("today-tab-line-payments")).backgroundColor).toBe("transparent");
    // The word does not change its width when chosen, so its neighbours stand still.
    expect(flat(screen.getByText("До дохода")).fontWeight).toBe(flat(screen.getByText("Платежи")).fontWeight);
  });

  it("not a framed control: no fill, no border, no corner; each tab is tall enough to press", async () => {
    await render(<TodayTabs tabs={THREE} chosen="until" onChoose={jest.fn()} />);
    for (const node of [row(), ...screen.getAllByRole("tab")]) {
      const style = flat(node);
      expect(style.backgroundColor).toBeUndefined();
      expect(style.borderWidth).toBeUndefined();
      expect(style.borderRadius).toBeUndefined();
    }
    for (const tab of screen.getAllByRole("tab")) expect(flat(tab).minHeight).toBeGreaterThanOrEqual(touchMin);
  });

  it("a short word is still wide enough to press: each tab's touch reaches half the gap to either side, no further", async () => {
    await render(<TodayTabs tabs={[THREE[0], { key: "month", title: "Май" }]} chosen="until" onChoose={jest.fn()} />);
    const gap = flat(row()).columnGap as number;
    for (const tab of screen.getAllByRole("tab")) {
      const slop = tab.props.hitSlop as { left: number; right: number };
      // «Май» at 15 pt is about 30 pt wide: with the reach on both sides it is past 44.
      expect(30 + slop.left + slop.right).toBeGreaterThanOrEqual(touchMin);
      // Two neighbours' areas meet in the middle of the gap and do not overlap.
      expect(slop.right + slop.left).toBeLessThanOrEqual(gap);
    }
  });

  it("a pressed tab asks for its key", async () => {
    const onChoose = jest.fn();
    await render(<TodayTabs tabs={THREE} chosen="until" onChoose={onChoose} />);
    await fireEvent.press(screen.getByRole("tab", { name: "Декабрь" }));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("month");
  });

  it("one tab is still a row with that tab; none is nothing", async () => {
    const { rerender } = await render(<TodayTabs tabs={[THREE[2]]} chosen="month" onChoose={jest.fn()} />);
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Декабрь", selected: true })).toBeTruthy();
    await rerender(<TodayTabs tabs={[]} chosen="month" onChoose={jest.fn()} />);
    expect(screen.queryByTestId("today-tabs")).toBeNull();
    expect(screen.queryByText(/./)).toBeNull();
  });

  it("26 pt of air above the row, of which the screen's own gap is 12; the words may wrap at a large text size", async () => {
    await render(<TodayTabs tabs={THREE} chosen="until" onChoose={jest.fn()} />);
    const style = flat(row());
    expect(style.marginTop).toBe(26 - tokens.space.md);
    expect(style).toMatchObject({ flexDirection: "row", flexWrap: "wrap" });
  });
});
