import { act, render, screen, within } from "@testing-library/react-native";
import { Dimensions, StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { DateRow, ListRow, ListRows, PlanSection } from "./PlanList";

const { color, radius } = tokens;
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

describe("PlanList, soft graphite (variant «Б»)", () => {
  it("a section's card is one step above the screen, rounder, with no line around it", async () => {
    await render(
      <PlanSection title="Счета">
        <ListRow key="a" icon="cash" label="Наличные" value={"15\u00A0600\u00A0₴"} />
      </PlanSection>,
    );
    const card = flat(screen.getByTestId("plan-card"));
    expect(card.backgroundColor).toBe(color.card.fill);
    expect(card.borderRadius).toBe(radius.card);
    expect(card.borderWidth ?? 0).toBe(0);
    expect(flat(screen.getByText("Счета")).color).toBe(color.list.secondary);
  });

  it("draws the icon as a bare glyph, with no square behind it", async () => {
    await render(<ListRow icon="cash" label="Наличные" value={"15\u00A0600\u00A0₴"} onPress={() => {}} />);
    const icon = flat(screen.getByTestId("row-icon"));
    expect(icon.backgroundColor).toBeUndefined();
    expect(icon.borderRadius).toBeUndefined();
  });

  it("puts the value in a softer grey than the name, and a count quieter still", async () => {
    await render(
      <ListRows>
        <ListRow key="a" icon="cash" label="Наличные" value={"15\u00A0600\u00A0₴"} />
        <ListRow key="b" icon="arrowDown" label="Доходы" value="2" quiet />
      </ListRows>,
    );
    expect(flat(screen.getByText("Наличные")).color).toBe(color.fg.default);
    expect(flat(screen.getByText("15\u00A0600\u00A0₴")).color).toBe(color.list.value);
    expect(flat(screen.getByText("2")).color).toBe(color.list.secondary);
  });

  it("starts the hairline between rows at the text, after the icon, not at the card's edge", async () => {
    await render(
      <ListRows>
        <ListRow key="a" icon="cash" label="Наличные" value={"15\u00A0600\u00A0₴"} />
        <ListRow key="b" icon="card" label="Чёрная карта" value={"1\u00A0700\u00A0₴"} />
      </ListRows>,
    );
    const [first, second] = screen.getAllByTestId("row-line");
    expect(flat(first!).borderTopWidth ?? 0).toBe(0);
    expect(flat(second!)).toMatchObject({ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge });
    // The row as a whole (with its icon) has no line of its own.
    for (const row of screen.getAllByTestId("plan-row")) expect(flat(row).borderTopWidth ?? 0).toBe(0);
  });

  it("writes the date of «До дохода» on one line, «6 дек», in a column at least 56pt wide, tabular figures", async () => {
    await render(
      <ListRows>
        <DateRow key="a" date="2026-12-06" label="Квартплата" value={"−8\u00A0000\u00A0₴"} />
        <DateRow key="b" date="2026-12-15" label="Доход" value={"+60\u00A0000\u00A0₴"} income />
      </ListRows>,
    );
    const date = screen.getByText("6 дек");
    expect(flat(date)).toMatchObject({ color: color.list.secondary, fontVariant: ["tabular-nums"] });
    // At least 56pt so the column lines up at the default size, and free to grow with larger text.
    expect(flat(screen.getByTestId("date-column-2026-12-06"))).toMatchObject({ minWidth: 56 });
    expect(flat(screen.getByTestId("date-column-2026-12-06")).width).toBeUndefined();
    expect(screen.queryByText("6")).toBeNull();
    expect(screen.queryByText("дек")).toBeNull();
    expect(flat(screen.getByText("+60\u00A0000\u00A0₴")).color).toBe(color.money.income);
    expect(screen.getByLabelText("6 декабря, Квартплата, −8\u00A0000\u00A0₴")).toBeTruthy();
  });

  it("runs the hairline of the date rows from the card's left padding, across the date", async () => {
    await render(
      <ListRows>
        <DateRow key="a" date="2026-12-06" label="Квартплата" value={"−8\u00A0000\u00A0₴"} />
        <DateRow key="b" date="2026-12-12" label="Рассрочка" value={"−2\u00A0400\u00A0₴"} />
      </ListRows>,
    );
    const [first, second] = screen.getAllByTestId("date-row");
    expect(flat(first!).borderTopWidth ?? 0).toBe(0);
    expect(flat(second!)).toMatchObject({ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge });
  });
});

describe("a row of «Разделы» (Н3)", () => {
  const textSize = (fontScale: number) => act(() => Dimensions.set({ window: { ...Dimensions.get("window"), fontScale }, screen: Dimensions.get("screen") }));
  const jestScale = Dimensions.get("window").fontScale;
  afterEach(() => textSize(jestScale));
  const goal = () => <ListRow part label="Цели" subtitle="Отпуск" value={"1\u00A0200\u00A0$ из 5\u00A0000\u00A0$"} hint="как вслух" onPress={() => {}} />;

  it("at the usual text size the value stands on the right and cannot push the name off the row", async () => {
    await textSize(1);
    await render(goal());
    expect(within(screen.getByTestId("row-text")).queryByText(/из/)).toBeNull();
    expect(flat(screen.getByText(/из/))).toMatchObject({ maxWidth: "60%", textAlign: "right" });
  });

  it("at a large text size the value goes under the name, whole, with the row's full width", async () => {
    await textSize(2);
    await render(goal());
    const value = within(screen.getByTestId("row-text")).getByText(/из/);
    expect(flat(value).maxWidth).toBeUndefined();
    for (const text of [value, screen.getByText("Цели"), screen.getByText("Отпуск")]) expect(text.props.numberOfLines).toBeUndefined();
  });

  it("other rows keep the value on the right at any text size", async () => {
    await textSize(2);
    await render(<ListRow label="Наличные" value={"15\u00A0600\u00A0₴"} />);
    expect(within(screen.getByTestId("row-text")).queryByText(/₴/)).toBeNull();
    expect(flat(screen.getByText(/₴/)).maxWidth).toBeUndefined();
  });

  it("is read by its own words when it has them", async () => {
    await render(goal());
    expect(screen.getByRole("button", { name: "Цели" }).props.accessibilityHint).toBe("как вслух");
  });

  it("a quiet row is drawn in the secondary grey and wraps instead of being cut", async () => {
    await render(<ListRow quietLabel label="Добавить: доход, платёж, рассрочку, налог, займ, цель" onPress={() => {}} />);
    const label = screen.getByText(/^Добавить/);
    expect(flat(label).color).toBe(color.list.secondary);
    expect(label.props.numberOfLines).toBeUndefined();
  });
});
