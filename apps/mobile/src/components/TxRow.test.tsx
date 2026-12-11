import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { txFixture } from "../testing";
import { TxRow } from "./TxRow";

const { color, radius } = tokens;
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

describe("TxRow, soft graphite (variant «Б»)", () => {
  it("sits on the solid card fill, rounded at the ends of the day, with the icon a bare glyph", async () => {
    await render(
      <>
        <TxRow tx={txFixture({ id: 1 })} onPress={() => {}} first last={false} />
        <TxRow tx={txFixture({ id: 2 })} onPress={() => {}} first={false} last />
      </>,
    );
    const [top, bottom] = screen.getAllByRole("button");
    expect(flat(top!)).toMatchObject({ backgroundColor: color.card.fill, borderTopLeftRadius: radius.card });
    expect(flat(bottom!)).toMatchObject({ backgroundColor: color.card.fill, borderBottomLeftRadius: radius.card });
    const icon = flat(screen.getAllByTestId(/^tx-icon-/)[0]!);
    expect(icon.backgroundColor).toBeUndefined();
  });

  it("starts the hairline between operations at the text, after the icon", async () => {
    await render(
      <>
        <TxRow tx={txFixture({ id: 1 })} onPress={() => {}} first last={false} />
        <TxRow tx={txFixture({ id: 2 })} onPress={() => {}} first={false} last />
      </>,
    );
    for (const row of screen.getAllByRole("button")) expect(flat(row).borderTopWidth ?? 0).toBe(0);
    const [first, second] = screen.getAllByTestId("tx-line");
    expect(flat(first!).borderTopWidth ?? 0).toBe(0);
    expect(flat(second!)).toMatchObject({ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge });
  });
});

describe("TxRow, the type under the title (ЯВ4)", () => {
  // As the server stores «Поступление» from «+»: type person_in on the cash wallet, entered by hand.
  const received = { type: "person_in" as const, category: null, amount: 50_000, amountUah: 50_000 };

  it("names cash received by hand as the «+» menu does, «Поступление»", async () => {
    await render(
      <TxRow
        tx={txFixture({ ...received, accountKind: "cash", manual: true, description: "Получил наличные" })}
        onPress={() => {}}
        first
        last
      />,
    );
    expect(screen.getByText("Поступление")).toBeTruthy();
    expect(screen.queryByText("От человека")).toBeNull();
  });

  it("keeps «От человека» on a bank row of the same type", async () => {
    await render(
      <TxRow tx={txFixture({ ...received, counterName: "Олена К.", manual: false })} onPress={() => {}} first last />,
    );
    expect(screen.getByText("От человека")).toBeTruthy();
    expect(screen.queryByText("Поступление")).toBeNull();
  });
});

describe("TxRow, an exchanged transfer (О1)", () => {
  const transfer = txFixture({ counterName: "Олег К.", description: "Перевод на карту", amount: -400_000, amountUah: -400_000, type: "own_transfer", category: "own" });
  const solana = { target: "manual" as const, balanceId: 9, name: "Solana", received: 10_000, currency: "USD", counted: true };
  const cash = { target: "cash" as const, balanceId: null, name: "Наличные", received: 150_000, currency: "UAH", counted: true };

  it("reads as an exchange and into what: the amount given without a minus, what came under it in the accent", async () => {
    await render(<TxRow tx={{ ...transfer, exchangeTo: solana }} onPress={() => {}} first last />);
    expect(screen.getByText("Обмен · Solana")).toBeTruthy();
    expect(screen.getByText("Олег К.")).toBeTruthy();
    expect(screen.getByText("4 000 ₴")).toBeTruthy();
    expect(screen.queryByText("−4 000 ₴")).toBeNull();
    expect(flat(screen.getByText("→ 100 $")).color).toBe(color.accent.signal);
    // Not «Перевод между своими счетами», the type it is stored with.
    expect(screen.queryByText("Перевод между своими счетами")).toBeNull();
  });

  it("cash is named as cash", async () => {
    await render(<TxRow tx={{ ...transfer, counterName: "Аня", exchangeTo: cash }} onPress={() => {}} first last />);
    expect(screen.getByText("Обмен · Наличные")).toBeTruthy();
    expect(screen.getByText("→ 1 500 ₴ наличными")).toBeTruthy();
  });

  it("an account deleted since still names where the money went", async () => {
    await render(<TxRow tx={{ ...transfer, exchangeTo: { ...solana, balanceId: null, counted: false } }} onPress={() => {}} first last />);
    expect(screen.getByText("Обмен · Solana")).toBeTruthy();
    expect(screen.getByText("→ 100 $")).toBeTruthy();
  });

  it("a transfer that is no exchange, and one from an older server without the field, is the row it was", async () => {
    const old = { ...transfer };
    delete (old as Partial<typeof old>).exchangeTo;
    await render(
      <>
        <TxRow tx={{ ...transfer, id: 1, exchangeTo: null }} onPress={() => {}} first last={false} />
        <TxRow tx={{ ...old, id: 2 }} onPress={() => {}} first={false} last />
      </>,
    );
    expect(screen.getAllByText("Олег К.")).toHaveLength(2);
    expect(screen.getAllByText("Перевод между своими счетами")).toHaveLength(2);
    expect(screen.getAllByText("−4 000 ₴")).toHaveLength(2);
    expect(screen.queryByText(/Обмен/)).toBeNull();
    expect(screen.queryByText(/→/)).toBeNull();
  });

  it("still processed by the bank: VoiceOver hears the exchange, the person, both amounts", async () => {
    await render(<TxRow tx={{ ...transfer, hold: true, exchangeTo: solana }} onPress={() => {}} first last />);
    expect(screen.getByRole("button").props.accessibilityLabel).toBe("Обмен · Solana, Олег К., 4 000 ₴, → 100 $, в обработке");
  });
});
