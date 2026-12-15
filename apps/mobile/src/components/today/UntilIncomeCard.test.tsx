import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import type { PaceDto, RunwayDto } from "@hale/contracts";
import { UntilIncomeCard } from "./UntilIncomeCard";

const { color, touchMin } = tokens;
const TODAY = "2026-11-11";
const LINE = "Добавьте, когда обычно приходит доход, — появится, сколько останется к доходу.";
const HIDDEN = { includeHiddenElements: true };
const noop = () => undefined;

const run = (over: Partial<RunwayDto> = {}): RunwayDto => ({
  endOn: "2026-11-15",
  incomeOn: "2026-11-15",
  reserve: 310_000,
  zeroOn: null,
  points: [
    { date: "2026-11-11", balance: 1_350_000 },
    { date: "2026-11-13", balance: 1_026_000 },
    { date: "2026-11-15", balance: 310_000 },
  ],
  events: [{ id: "7", date: "2026-11-13", name: "Квартплата", amount: 300_000 }],
  ...over,
});
/** No income date (ЯВ20б): the server spreads the limit over 30 days and the line goes under zero on the 25th. */
const undated = (): RunwayDto =>
  run({
    incomeOn: null,
    endOn: "2026-12-10",
    reserve: -850_000,
    zeroOn: "2026-11-25",
    points: [
      { date: "2026-11-11", balance: 500_000 },
      { date: "2026-11-25", balance: 0 },
      { date: "2026-12-10", balance: -850_000 },
    ],
  });
const pace = (): PaceDto => ({ avgDaily: 120_000, runOutOn: "2026-11-13", incomeOn: "2026-11-15" });

describe("UntilIncomeCard", () => {
  it("with an income date: the figure with its caption and the chart, and no line about the date", async () => {
    await render(<UntilIncomeCard runway={run()} pace={null} daysLeft={5} today={TODAY} onOpenPace={noop} onPay={noop} onAddIncomeDate={noop} />);
    expect(screen.getByTestId("panel-figure")).toBeTruthy();
    expect(screen.getByText("останется к доходу, 15 ноя")).toBeTruthy();
    expect(screen.getByTestId("runway-chart")).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
    expect(screen.queryByTestId("income-date-line")).toBeNull();
  });

  describe("with no income date (ЯВ20б, the owner's Б1)", () => {
    it("one quiet line takes the place of the head and the chart: no figure, no «на 30 дней», no chart", async () => {
      await render(<UntilIncomeCard runway={undated()} pace={null} today={TODAY} onOpenPace={noop} onPay={noop} onAddIncomeDate={noop} />);
      const line = screen.getByTestId("income-date-line");
      expect(within(line).getByText(LINE)).toBeTruthy();
      expect(screen.queryByTestId("runway-chart", HIDDEN)).toBeNull();
      expect(screen.queryByTestId("panel-figure")).toBeNull();
      expect(screen.queryByText(/30 дней|Не хватит|Останется|не хватит|останется к доходу,/, HIDDEN)).toBeNull();
      expect(screen.queryByText(/₴/, HIDDEN)).toBeNull();
      expect(screen.queryByLabelText(/₴/)).toBeNull();
    });

    it("the line is a button tall enough to press, in the muted text colour, with a quiet chevron: no accent, no sand, no red", async () => {
      await render(<UntilIncomeCard runway={undated()} pace={null} today={TODAY} onOpenPace={noop} onPay={noop} onAddIncomeDate={noop} />);
      const line = screen.getByRole("button", { name: LINE });
      expect(StyleSheet.flatten(line.props.style).minHeight).toBeGreaterThanOrEqual(touchMin);
      expect(StyleSheet.flatten(within(line).getByText(LINE).props.style).color).toBe(color.fg.muted);
      expect(within(line).getByTestId("income-date-chevron", HIDDEN)).toBeTruthy();
    });

    it("pressing the line asks for the income's form", async () => {
      const onAddIncomeDate = jest.fn();
      await render(<UntilIncomeCard runway={undated()} pace={null} today={TODAY} onOpenPace={noop} onPay={noop} onAddIncomeDate={onAddIncomeDate} />);
      await fireEvent.press(screen.getByRole("button", { name: LINE }));
      expect(onAddIncomeDate).toHaveBeenCalledTimes(1);
    });

    it("the plan's row and the pace line stay, under the line", async () => {
      const onOpenPace = jest.fn();
      const plan = { dailyLimit: 45_000, onOpen: jest.fn() };
      await render(<UntilIncomeCard runway={undated()} pace={pace()} today={TODAY} plan={plan} onOpenPace={onOpenPace} onPay={noop} onAddIncomeDate={noop} />);
      const texts = screen.getAllByText(/./).map((t) => t.props.children as string);
      const at = (t: string | RegExp) => texts.findIndex((x) => (typeof t === "string" ? x === t : t.test(String(x))));
      expect(at(LINE)).toBe(0);
      expect(at("План до дохода")).toBeGreaterThan(0);
      await fireEvent.press(screen.getByRole("button", { name: "План до дохода: 450 ₴ в день" }));
      expect(plan.onOpen).toHaveBeenCalled();
      const paceButton = screen.getByHintText("Открывает темп трат");
      expect(at(paceButton.props.accessibilityLabel as string)).toBeGreaterThan(0);
      await fireEvent.press(paceButton);
      expect(onOpenPace).toHaveBeenCalled();
    });
  });
});
