import { render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { todayFixture } from "../../testing";
import { CapitalHead } from "./CapitalHead";
import { LimitCard } from "./LimitCard";
import { PanelFigure } from "./PanelFigure";

jest.mock("../../metal", () => {
  const { View } = require("react-native");
  return { LimitArc: () => <View testID="limit-visual" /> };
});

const { color, type } = tokens;
const noop = () => undefined;
const flat = (node: { props: { style?: unknown } }) => (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, unknown>;

/**
 * The big figures draw their «₴» apart from the number (task Ф1): after it, smaller and quieter, in the same text, so
 * it stands on the number's baseline — as on the owner's reference, «212 400» large and then the sign.
 *
 * The testing library collapses whitespace in the text it reads, so the no-break space is checked on the children.
 */
function expectSignAfter(figure: ReturnType<typeof screen.getByText>, number: string) {
  const children = figure.props.children as unknown[];
  // The number first, whole, then the sign's own text: nothing stands before the number.
  expect(children).toHaveLength(2);
  expect(children[0]).toBe(number);
  const sign = within(figure).getByText("₴");
  expect(sign.props.children).toEqual([" ", "₴"]);
  return sign;
}

describe("the sign of a big figure stands after the number (Ф1)", () => {
  it("«Мои деньги»: the number, then a «₴» half its size and quiet; one line", async () => {
    await render(<CapitalHead total={21_240_000} change={null} onOpenParts={noop} />);
    const figure = screen.getByTestId("capital-total");
    expect(figure).toHaveTextContent("212 400 ₴");
    const sign = expectSignAfter(figure, "212 400");
    expect(flat(sign)).toMatchObject({ fontSize: type.hero.fontSize / 2, color: color.fg.subtle });
    // No spacing of its own any more: it would stand after the sign, at the line's end.
    expect(flat(sign).letterSpacing).toBeUndefined();
    expect(figure.props.numberOfLines).toBe(1);
    expect(screen.getByRole("button").props.accessibilityLabel).toBe("Мои деньги 212 400 ₴");
  });

  it("«Мои деньги» below zero: a real minus before the number, the sign still after it", async () => {
    await render(<CapitalHead total={-141_000} change={null} onOpenParts={noop} />);
    const figure = screen.getByTestId("capital-total");
    expect(figure).toHaveTextContent("−1 410 ₴");
    expectSignAfter(figure, "−1 410");
  });

  it("«Мои деньги» of thousands: every digit is there (the old code cut the first character off as the sign)", async () => {
    await render(<CapitalHead total={124_000} change={null} onOpenParts={noop} />);
    expectSignAfter(screen.getByTestId("capital-total"), "1 240");
  });

  it("a panel's figure: the number, then a small quiet «₴»; in sand both are sand", async () => {
    const { rerender } = await render(<PanelFigure amount={1_822_000} caption="потрачено" />);
    const figure = screen.getByText("18 220 ₴");
    const sign = expectSignAfter(figure, "18 220");
    expect(flat(sign)).toMatchObject({ fontSize: 14, color: color.fg.subtle });
    expect(flat(sign).letterSpacing).toBeUndefined();
    await rerender(<PanelFigure amount={240_000} caption="не хватит к доходу, 10 дек" sand />);
    const short = screen.getByText("2 400 ₴");
    expect(flat(short).color).toBe(color.limit.low);
    expect(flat(expectSignAfter(short, "2 400")).color).toBe(color.limit.low);
  });

  it("the day's limit in the arc: the number, then a «₴» half its size and quiet", async () => {
    await render(<LimitCard state={{ ...todayFixture().state, dailyLimit: 250_000, leftToday: 124_000 }} streak={0} onOpenCalendar={noop} />);
    const figure = screen.getByText("1 240 ₴");
    const sign = expectSignAfter(figure, "1 240");
    expect(flat(sign)).toMatchObject({ fontSize: type.hero.fontSize / 2, color: color.fg.subtle });
    expect(flat(sign).letterSpacing).toBeUndefined();
  });
});
