import { render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { capitalDayFixture } from "../testing";
import { PERIODS } from "../capital";
import { TodaySkeleton } from "./TodaySkeleton";
import { CapitalChart } from "./today/CapitalChart";
import { CapitalHead } from "./today/CapitalHead";
import { CapitalRows } from "./today/CapitalRows";
import { PeriodSwitch } from "./today/PeriodSwitch";

const { color, space, touchMin, type } = tokens;

type Style = Record<string, unknown>;
type Node = { props: { style?: unknown; testID?: string }; children: (Node | string)[] | null };

const flat = (id: string) => (StyleSheet.flatten(screen.getByTestId(id).props.style) ?? {}) as Style;
const flatOf = (node: { props: { style?: unknown } }) => (StyleSheet.flatten(node.props.style as never) ?? {}) as Style;
const num = (v: unknown) => (typeof v === "number" ? v : 0);
/** What a block adds to its column: the margin above it and its own height. */
const takes = (id: string) => num(flat(id).marginTop) + num(flat(id).height);
const everyNode = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap((c) => (typeof c === "string" ? [] : everyNode(c)))];
const noop = () => undefined;

describe("the loading skeleton of Today", () => {
  it("keeps the label and the testID the screen and VoiceOver rely on", async () => {
    await render(<TodaySkeleton />);
    expect(screen.getByTestId("today-skeleton").props.accessibilityLabel).toBe("Загрузка");
  });

  it("has no card: nothing in it is filled but the loading bars, and nothing is padded or rounded like a card", async () => {
    await render(<TodaySkeleton />);
    const nodes = everyNode(screen.toJSON() as unknown as Node);
    for (const node of nodes) {
      const style = (StyleSheet.flatten(node.props.style as never) ?? {}) as Style;
      if (style.backgroundColor !== undefined) expect(style.backgroundColor).toBe(color.skeleton);
      expect(style.borderRadius).not.toBe(tokens.radius.card);
      expect(style.paddingHorizontal ?? 0).toBe(0);
    }
  });

  it("the header has no date: its row only keeps the height of the loaded one (Н1а)", async () => {
    await render(<TodaySkeleton />);
    // `TodayHeader`: the row is as tall as its `touchMin` buttons.
    expect(flat("skeleton-header")).toMatchObject({ minHeight: touchMin });
    expect((screen.getByTestId("skeleton-header") as unknown as Node).children ?? []).toHaveLength(0);
  });

  it("the shape of the capital screen on an ordinary day, top to bottom, with the screen's own gap between the blocks (К3)", async () => {
    await render(<TodaySkeleton />);
    const rows = ((screen.getByTestId("today-skeleton") as unknown as Node).children ?? []).map((c) => (typeof c === "string" ? c : c.props.testID));
    expect(rows).toEqual(["skeleton-header", "skeleton-capital", "skeleton-chart", "skeleton-periods", "skeleton-rows"]);
    // The screen puts `space.md` between its rows (`styles.content` in `screens/Today.tsx`), and so does the skeleton.
    expect(flat("today-skeleton").gap).toBe(space.md);
    // No place for the arc, the word tabs or a line of action.
    for (const gone of ["skeleton-limit", "skeleton-tabs", "skeleton-until-income", "skeleton-phrase"]) expect(screen.queryByTestId(gone)).toBeNull();
  });

  it("«Капитал», the figure and the change are as tall as the loaded head, whose lines are those of its texts", async () => {
    const loading = await render(<TodaySkeleton />);
    const skeleton = { top: flat("skeleton-capital").marginTop, label: flat("skeleton-capital-label").height, figure: flat("skeleton-capital-figure").height, change: flat("skeleton-capital-change").height };
    expect(skeleton).toEqual({ top: space.sm, label: type.body.lineHeight, figure: type.hero.lineHeight, change: type.label.lineHeight });
    await loading.unmount();

    await render(<CapitalHead total={21_240_000} change={null} onOpenParts={noop} />);
    const head = screen.getByTestId("capital-head");
    expect(flatOf(head).marginTop).toBe(skeleton.top);
    expect(flatOf(within(head).getByText("Мои деньги")).lineHeight).toBe(skeleton.label);
    expect(flatOf(screen.getByTestId("capital-total")).lineHeight).toBe(skeleton.figure);
    // The change keeps its line when nothing is said.
    expect(flatOf(screen.getByTestId("capital-change"))).toMatchObject({ lineHeight: skeleton.change, minHeight: skeleton.change });
  });

  it("the chart and the captions under it are as tall as the loaded ones", async () => {
    const loading = await render(<TodaySkeleton />);
    const skeleton = { canvas: flat("skeleton-chart-canvas").height, gap: flat("skeleton-chart-axis").marginTop, axis: flat("skeleton-chart-axis").height };
    expect(flat("skeleton-chart-canvas").backgroundColor).toBe(color.skeleton);
    expect(skeleton.canvas).toBe(180);
    await loading.unmount();

    await render(<CapitalChart days={[capitalDayFixture("2026-11-01", 100), capitalDayFixture("2026-11-02", 200)]} from="2026-10-03" to="2026-11-02" />);
    expect(flat("capital-canvas").height).toBe(skeleton.canvas);
    expect(flat("capital-chart").gap).toBe(skeleton.gap);
    expect(flatOf(screen.getByTestId("capital-axis", { includeHiddenElements: true })).height).toBe(skeleton.axis);
  });

  it("one bar where the period switch is, in a row as tall as the loaded one", async () => {
    const loading = await render(<TodaySkeleton />);
    expect(flat("skeleton-periods")).toMatchObject({ height: touchMin, flexDirection: "row" });
    expect(within(screen.getByTestId("skeleton-periods")).getAllByTestId("skeleton-bar")).toHaveLength(1);
    const height = takes("skeleton-periods");
    await loading.unmount();

    await render(<PeriodSwitch periods={PERIODS} chosen="month" onChoose={noop} />);
    // The control itself is `touchMin` high (`Segmented.tsx`), and so is its row.
    expect(flat("capital-periods").height).toBe(height);
  });

  it("three rows, each as tall as a loaded one, with a bar for the name and a bar for the figure", async () => {
    const loading = await render(<TodaySkeleton />);
    const rows = screen.getAllByTestId("skeleton-row");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(flatOf(row)).toMatchObject({ height: 64, flexDirection: "row", justifyContent: "space-between" });
      expect(within(row).getAllByTestId("skeleton-bar")).toHaveLength(2);
    }
    const height = flatOf(rows[0]!).height;
    await loading.unmount();

    await render(<CapitalRows rows={[{ key: "until", label: "Свободно до дохода", note: "До 10 дек · платежи учтены", value: "16\u00A0000\u00A0₴", sand: false, spoken: "Свободно до дохода: 16\u00A0000\u00A0₴. До 10 дек · платежи учтены" }]} onOpen={noop} />);
    expect(flat("capital-row-until").minHeight).toBe(height);
  });
});
