import { fireEvent, render, screen } from "@testing-library/react-native";
import { FirstLaunch } from "./FirstLaunch";

jest.mock("../../metal", () => {
  const { View } = require("react-native");
  return {
    LimitArc: ({ level, state, entrance = 0 }: { level: number; state: string | null; entrance?: number }) => (
      <View testID="limit-visual" accessibilityHint={`arc:${state ?? "none"}:${level}:${entrance}`} />
    ),
  };
});

const HIDDEN = { includeHiddenElements: true };

describe("FirstLaunch (ЯВ20)", () => {
  it("says the sum comes with an income, in a header VoiceOver reads, with a short note and one button", async () => {
    const add = jest.fn();
    await render(<FirstLaunch onAddIncome={add} />);
    expect(screen.getByRole("header", { name: "Сумма на день появится, когда вы добавите доход" })).toBeTruthy();
    expect(screen.getByText("Название, примерная сумма и когда он обычно приходит. Изменить можно в любой момент.")).toBeTruthy();
    expect(screen.queryByText(/зарплат/i)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Добавить доход" }));
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("the arc is the track alone, still and hidden from VoiceOver, with no figure in it", async () => {
    await render(<FirstLaunch onAddIncome={() => undefined} />);
    expect(screen.getByTestId("limit-visual", HIDDEN).props.accessibilityHint).toBe("arc:none:0:0");
    expect(screen.getByText("Сегодня можно", HIDDEN)).toBeTruthy();
    expect(screen.queryByText("Сегодня можно")).toBeNull();
    expect(screen.queryByText(/\d/, HIDDEN)).toBeNull();
  });
});
