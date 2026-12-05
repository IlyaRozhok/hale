import { render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { ARC, ARC_HEIGHT, ARC_WIDTH } from "../metal/arc";
import { TodaySkeleton } from "./TodaySkeleton";
import { LAYOUT } from "./layout";

const { color, space, touchMin, type } = tokens;

/*
 * The numbers of the loaded «Сегодня», copied here on purpose (task ЧЛ3а): the sections keep them as closed constants,
 * so the skeleton and this test repeat them. If one changes at its source, change it here and in `TodaySkeleton.tsx`.
 */
/** `SECTION_GAP` in `components/today/LimitCard.tsx` and in `components/today/TodayTabs.tsx`. */
const SECTION_GAP = 26;
/** `ARC_TO_HEADING` in `components/today/LimitCard.tsx`. */
const ARC_TO_HEADING = 42;
/** `HEIGHT` in `components/Runway.tsx`. */
const RUNWAY_HEIGHT = 112;
/** `FIGURE_LINE` in `components/today/PanelFigure.tsx`. */
const FIGURE_LINE = 32;

type Style = Record<string, unknown>;
type Node = { props: { style?: unknown; testID?: string }; children: (Node | string)[] | null };

const flat = (id: string) => (StyleSheet.flatten(screen.getByTestId(id).props.style) ?? {}) as Style;
const num = (v: unknown) => (typeof v === "number" ? v : 0);
/** What a block adds to its column: the margin above it and its own height. */
const takes = (id: string) => num(flat(id).marginTop) + num(flat(id).height);
const everyNode = (node: Node): Node[] => [node, ...(node.children ?? []).flatMap((c) => (typeof c === "string" ? [] : everyNode(c)))];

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
    }
    const limit = flat("skeleton-limit");
    expect(limit.backgroundColor).toBeUndefined();
    expect(limit.paddingHorizontal ?? 0).toBe(0);
    expect(limit.borderRadius ?? 0).toBe(0);
  });

  it("the header has no date: its row only keeps the height of the loaded one (Н1а)", async () => {
    await render(<TodaySkeleton />);
    // `TodayHeader`: the row is as tall as its `touchMin` buttons.
    expect(flat("skeleton-header")).toMatchObject({ minHeight: touchMin });
    expect((screen.getByTestId("skeleton-header") as unknown as Node).children ?? []).toHaveLength(0);
  });

  it("the limit has a placeholder for the arc, and inside it for the label and the figure, in that order (Н1а)", async () => {
    await render(<TodaySkeleton />);
    const ids = everyNode(screen.toJSON() as unknown as Node)
      .map((n) => n.props.testID)
      .filter((id): id is string => typeof id === "string" && id.startsWith("skeleton-limit-"));
    expect(ids).toEqual(["skeleton-limit-dial", "skeleton-limit-arc", "skeleton-limit-label", "skeleton-limit-figure"]);
  });

  it("each part of the limit stands where the loaded section has it", async () => {
    await render(<TodaySkeleton />);
    // The screen puts `space.md` between its rows (`styles.content` in `screens/Today.tsx`), and so does the skeleton.
    expect(flat("today-skeleton").gap).toBe(space.md);
    // `styles.section`: `SECTION_GAP` stands above the section and under it, the screen's own gap included; the arc is centred.
    expect(flat("skeleton-limit")).toMatchObject({ marginTop: SECTION_GAP - space.md, marginBottom: SECTION_GAP - space.md, alignItems: "center" });
    // `styles.dial` and `styles.inside`: the arc's canvas, the texts centred, the heading `ARC_TO_HEADING` under the arc's top.
    expect(flat("skeleton-limit-dial")).toMatchObject({ width: ARC_WIDTH, height: ARC_HEIGHT, paddingTop: ARC.pad + ARC_TO_HEADING, alignItems: "center" });
    // `styles.eyebrow`.
    expect(flat("skeleton-limit-label")).toMatchObject({ height: LAYOUT.eyebrow + 4 });
    // `styles.figure`: `space.xs` under the label, one line of `type.hero`.
    expect(flat("skeleton-limit-figure")).toMatchObject({ marginTop: space.xs, height: type.hero.lineHeight });
  });

  it("the arc is a ring where the loaded one is drawn, cut off under its ends, and takes no room in the column", async () => {
    await render(<TodaySkeleton />);
    const ring = flat("skeleton-limit-arc");
    // `metal/arc.ts`: the ring stands `ARC.pad` inside its canvas.
    expect(ring).toMatchObject({ position: "absolute", top: ARC.pad, left: ARC.pad, width: ARC.radius * 2, height: ARC.radius * 2, borderRadius: ARC.radius, borderWidth: ARC.stroke });
    expect(ring.borderColor).toBe(color.skeleton);
    expect(ring.backgroundColor).toBeUndefined();
    const box = StyleSheet.flatten((screen.getByTestId("skeleton-limit-arc").parent as unknown as Node).props.style as never) as Style;
    // The loaded arc ends 20° under the ring's middle: what is below is not drawn.
    expect(box).toMatchObject({ position: "absolute", top: 0, left: 0, width: ARC_WIDTH, overflow: "hidden" });
    expect(box.height).toBe(ARC_HEIGHT - ARC.pad);
    expect(Math.abs(Number(box.height) - (ARC.pad + ARC.radius + ARC.radius * Math.sin((20 * Math.PI) / 180)))).toBeLessThan(1);
  });

  it("the limit is as tall as the loaded section with a limit, and its texts fit inside the arc", async () => {
    await render(<TodaySkeleton />);
    // `LimitCard.tsx` with a limit: the dial is the arc's canvas, whatever stands inside it.
    const loaded = ARC_HEIGHT;
    expect(loaded).toBe(190);
    expect(flat("skeleton-limit-dial").height).toBe(loaded);
    const inside = num(flat("skeleton-limit-dial").paddingTop) + takes("skeleton-limit-label") + takes("skeleton-limit-figure");
    expect(inside).toBe(148);
    expect(inside).toBeLessThanOrEqual(loaded);
  });

  it("no place is kept for a line under the sum: an ordinary day has none (Н1в, Н1г)", async () => {
    await render(<TodaySkeleton />);
    expect(screen.queryByTestId("skeleton-phrase")).toBeNull();
    // The root's own rows, top to bottom: the shape of the loaded screen on an ordinary day.
    const rows = ((screen.getByTestId("today-skeleton") as unknown as Node).children ?? []).map((c) => (typeof c === "string" ? c : c.props.testID));
    expect(rows).toEqual(["skeleton-header", "skeleton-limit", "skeleton-tabs", "skeleton-until-income"]);
  });

  it("the tab row stands right under the limit: three words in a row as tall as the loaded tabs (Н1б)", async () => {
    await render(<TodaySkeleton />);
    // `TodayTabs.tsx`: `SECTION_GAP` above the row, the screen's own gap included; each tab is `touchMin` tall.
    expect(flat("skeleton-tabs")).toMatchObject({ marginTop: SECTION_GAP - space.md, height: touchMin, flexDirection: "row", columnGap: space.xl });
    expect(flat("skeleton-tabs").backgroundColor).toBeUndefined();
    expect(within(screen.getByTestId("skeleton-tabs")).getAllByTestId("skeleton-bar")).toHaveLength(3);
    const ids = everyNode(screen.toJSON() as unknown as Node).map((n) => n.props.testID);
    expect(ids.indexOf("skeleton-limit")).toBeLessThan(ids.indexOf("skeleton-tabs"));
    expect(ids.indexOf("skeleton-tabs")).toBeLessThan(ids.indexOf("skeleton-until-income"));
  });

  it("one panel in the new shape: the figure's line and the chart, as tall as the loaded «До дохода» on a calm day (Н1б)", async () => {
    await render(<TodaySkeleton />);
    // The panel follows the tab row at the screen's own gap: no margin and no fill of its own.
    expect(flat("skeleton-until-income").marginTop).toBeUndefined();
    expect(flat("skeleton-until-income").backgroundColor).toBeUndefined();
    // `PanelFigure.tsx`: the figure at the left and the caption at the right, on one line.
    expect(flat("skeleton-until-figure")).toMatchObject({ height: FIGURE_LINE, flexDirection: "row", justifyContent: "space-between" });
    expect(within(screen.getByTestId("skeleton-until-figure")).getAllByTestId("skeleton-bar")).toHaveLength(2);
    // `styles.section` in `UntilIncomeCard.tsx` (gap `space.sm`), then `Runway.tsx`: the chart (`HEIGHT`) and nothing under it.
    expect(flat("skeleton-until-chart")).toMatchObject({ marginTop: space.sm, height: RUNWAY_HEIGHT });
    // No header of the section, no second line and no axis any more.
    for (const gone of ["head", "under", "axis"]) expect(screen.queryByTestId(`skeleton-until-${gone}`)).toBeNull();
    const loaded = FIGURE_LINE + space.sm + RUNWAY_HEIGHT;
    expect(loaded).toBe(152);
    const skeleton = ["figure", "chart"].reduce((sum, part) => sum + takes(`skeleton-until-${part}`), 0);
    expect(skeleton).toBe(loaded);
  });
});
