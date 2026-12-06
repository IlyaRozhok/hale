import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import type { RunwayDto, TodayDto } from "@hale/contracts";
import { watchMotion } from "../../testing";
import { PaymentsSection } from "./PaymentsSection";

const TODAY = "2026-11-24";
type Event = RunwayDto["events"][number];
const { color, touchMin } = tokens;

const event = (id: string, date: string, amount: number, name: string): Event => ({ id, date, name, amount });
const due = (id: string, dueOn: string): TodayDto["upcoming"][number] => ({ id, name: "—", amount: 1, dueOn, kind: "obligation", currency: "UAH" });
const run = (events: Event[], over: Partial<RunwayDto> = {}): RunwayDto => ({ endOn: "2026-12-03", incomeOn: "2026-12-03", reserve: 520_000, zeroOn: null, points: [], events, ...over });
const three = [event("1", "2026-11-25", 1_700_000, "Квартплата"), event("2", "2026-11-28", 35_000, "Интернет"), event("3", "2026-12-02", 445_000, "Рассрочка")];
const five = [...three, event("4", "2026-12-02", 250_000, "Телефон"), event("5", "2026-12-03", 100_000, "Спортзал")];
const listed = (events: Event[]) => events.map((e) => due(e.id, e.date));
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

describe("PaymentsSection (ЧЛ6, Н1б)", () => {
  it("is not drawn without payments, without an income date and without a runway", async () => {
    const { rerender } = await render(<PaymentsSection runway={run([])} upcoming={[]} today={TODAY} />);
    expect(screen.queryByTestId("payments-section")).toBeNull();
    await rerender(<PaymentsSection runway={run(three, { incomeOn: null })} upcoming={listed(three)} today={TODAY} />);
    expect(screen.queryByTestId("payments-section")).toBeNull();
    await rerender(<PaymentsSection runway={null} upcoming={listed(three)} today={TODAY} />);
    expect(screen.queryByTestId("payments-section")).toBeNull();
    expect(screen.queryByText(/./)).toBeNull();
  });

  it("one figure — the sum of every payment before the income — with the caption «до дохода»; no header of its own, no card", async () => {
    await render(<PaymentsSection runway={run(three)} upcoming={listed(three)} today={TODAY} />);
    const figure = within(screen.getByTestId("panel-figure"));
    expect(flat(figure.getByText("21\u00A0800\u00A0₴"))).toMatchObject({ color: color.fg.default, fontVariant: ["tabular-nums"] });
    expect(flat(figure.getByText("до дохода")).color).toBe(color.fg.muted);
    // The tab above names the section; the count of payments is not written, VoiceOver is told it.
    expect(screen.queryByText("Платежи")).toBeNull();
    expect(screen.queryByText(/\d до дохода/)).toBeNull();
    expect(screen.getByRole("header", { name: "Платежи, 3 до дохода · 21\u00A0800\u00A0₴" })).toBe(screen.getByTestId("panel-figure"));
    // It follows the tab row at the screen's own gap.
    const section = flat(screen.getByTestId("payments-section"));
    expect(section.marginTop).toBeUndefined();
    expect(section.backgroundColor).toBeUndefined();
  });

  it("the figure counts every payment, not only the rows", async () => {
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} />);
    expect(within(screen.getByTestId("panel-figure")).getByText("25\u00A0300\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText("Платежи, 5 до дохода · 25\u00A0300\u00A0₴")).toBeTruthy();
  });

  it("a row is one line: the date, the name, the amount at the right", async () => {
    await render(<PaymentsSection runway={run(three)} upcoming={listed(three)} today={TODAY} />);
    // The date is one text, «25 ноя», quiet; not a day over a month.
    for (const date of ["25 ноя", "28 ноя", "2 дек"]) expect(flat(screen.getByText(date))).toMatchObject({ color: color.fg.subtle });
    expect(screen.queryByText("25")).toBeNull();
    expect(screen.queryByText("ноя")).toBeNull();
    // The name stays on one line and is the one to give way; the amount is never cut.
    const name = screen.getByText("Квартплата");
    expect(name.props.numberOfLines).toBe(1);
    const amount = screen.getByText("17\u00A0000\u00A0₴");
    expect(amount.props.numberOfLines).toBeUndefined();
    expect(flat(amount)).toMatchObject({ fontSize: 15, flexShrink: 0, fontVariant: ["tabular-nums"] });
    expect(screen.getByText("350\u00A0₴")).toBeTruthy();
    expect(screen.getByText("4\u00A0450\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/^Ещё/)).toBeNull();
    // Date, name, amount — in that order in each row.
    const texts = screen.getAllByText(/./).map((t) => t.props.children as string);
    expect(texts.slice(texts.indexOf("28 ноя"), texts.indexOf("28 ноя") + 3)).toEqual(["28 ноя", "Интернет", "350\u00A0₴"]);
  });

  it("the due words are written only where they are sand: today, tomorrow and a waiting payment; never red", async () => {
    const events = [event("0", TODAY, 10_000, "Вода"), event("1", TODAY, 20_000, "Свет"), event("2", "2026-11-25", 30_000, "Газ"), event("3", "2026-11-28", 40_000, "Интернет")];
    const upcoming = [due("0", "2026-11-06"), due("1", TODAY), due("2", "2026-11-25"), due("3", "2026-11-28")];
    await render(<PaymentsSection runway={run(events)} upcoming={upcoming} today={TODAY} />);
    // The overdue one first, with the day it was really due at the left.
    const texts = screen.getAllByText(/./).map((t) => t.props.children as string);
    expect(texts.indexOf("Вода")).toBeLessThan(texts.indexOf("Свет"));
    expect(texts[texts.indexOf("Вода") - 1]).toBe("6 ноя");
    // Right under the name.
    expect(texts[texts.indexOf("Вода") + 1]).toBe("ждёт с 6 ноя");
    for (const words of ["ждёт с 6 ноя", "сегодня", "завтра"]) {
      expect(flat(screen.getByText(words))).toMatchObject({ fontSize: 12, color: color.limit.low });
    }
    // The fourth is not a row.
    expect(screen.getByText("Ещё 1 · 400\u00A0₴")).toBeTruthy();
    expect(screen.queryByText(/просроч/i)).toBeNull();
    for (const t of screen.getAllByText(/./)) {
      expect([color.limit.over, color.status.danger]).not.toContain(flat(t).color);
    }
  });

  it("a payment further away says no «через N дня» on the screen; VoiceOver is still told when it is due", async () => {
    await render(<PaymentsSection runway={run(three)} upcoming={listed(three)} today={TODAY} />);
    expect(screen.queryByText(/через/)).toBeNull();
    expect(screen.getByLabelText("Интернет, через 4 дня, 350\u00A0₴")).toBeTruthy();
    expect(screen.getByLabelText("Рассрочка, через 8 дней, 4\u00A0450\u00A0₴")).toBeTruthy();
    // Only the one due tomorrow has words under its name.
    expect(screen.getAllByText(/^(сегодня|завтра|ждёт с .+)$/)).toHaveLength(1);
  });

  it("a faint hairline between the rows, none above the first; each row is tall enough to press", async () => {
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} onPay={jest.fn()} onOpenPlan={jest.fn()} />);
    const rows = screen.getAllByRole("button");
    expect(rows).toHaveLength(4);
    expect(flat(rows[0]!).borderTopWidth).toBeUndefined();
    for (const row of rows.slice(1)) expect(flat(row)).toMatchObject({ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.card.edge });
    for (const row of rows) expect(flat(row).minHeight).toBeGreaterThanOrEqual(touchMin);
  });

  it("a pressed row asks to mark that payment paid", async () => {
    const onPay = jest.fn();
    await render(<PaymentsSection runway={run(three)} upcoming={listed(three)} today={TODAY} onPay={onPay} />);
    await fireEvent.press(screen.getByRole("button", { name: "Интернет, через 4 дня, 350\u00A0₴: отметить оплату" }));
    expect(onPay).toHaveBeenCalledTimes(1);
    expect(onPay).toHaveBeenCalledWith("2");
    expect(screen.getByRole("button", { name: "Квартплата, завтра, 17\u00A0000\u00A0₴: отметить оплату" })).toBeTruthy();
  });

  it("a payment `upcoming` does not list is plain text, not a button", async () => {
    const onPay = jest.fn();
    await render(<PaymentsSection runway={run(three)} upcoming={[due("1", "2026-11-25"), due("3", "2026-12-02")]} today={TODAY} onPay={onPay} />);
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Интернет/ })).toBeNull();
    expect(screen.getByLabelText("Интернет, через 4 дня, 350\u00A0₴")).toBeTruthy();
    await fireEvent.press(screen.getByText("Интернет"));
    expect(onPay).not.toHaveBeenCalled();
  });

  it("with nothing to call, the rows are plain text", async () => {
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Ещё 2 · 3\u00A0500\u00A0₴")).toBeTruthy();
  });

  it("more than three: «Ещё N · ₴сумма» is the last row and opens the plan", async () => {
    const onOpenPlan = jest.fn();
    const onPay = jest.fn();
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} onPay={onPay} onOpenPlan={onOpenPlan} />);
    expect(screen.queryByText("Телефон")).toBeNull();
    expect(screen.queryByText("Спортзал")).toBeNull();
    const more = screen.getByRole("button", { name: "Ещё 2 · 3\u00A0500\u00A0₴" });
    expect(screen.getAllByRole("button").at(-1)).toBe(more);
    await fireEvent.press(more);
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
    expect(onPay).not.toHaveBeenCalled();
  });
});

describe("PaymentsSection, the entrance (ЧЛ8)", () => {
  const appear = (id: string) => screen.getByTestId(`payment-appear-${id}`);
  const opacity = (id: string) => Number(JSON.stringify(flat(appear(id)).opacity));
  const ALL = ["1", "2", "3", "more"];
  let motion: ReturnType<typeof watchMotion>;
  beforeEach(() => {
    motion = watchMotion();
  });
  afterEach(() => motion.restore());

  it("without an entrance key every row is simply there and nothing is animated", async () => {
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} />);
    ALL.forEach((id) => expect(opacity(id)).toBe(1));
    expect(motion.asked()).toEqual([]);
  });

  it("with a key the rows start unseen and fade in one after another, «Ещё N» last, all well within a second", async () => {
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} entrance={1} />);
    ALL.forEach((id) => expect(opacity(id)).toBe(0));
    const asked = motion.asked();
    expect(asked.map((a) => a.delay)).toEqual([0, 70, 140, 210]);
    asked.forEach((a) => expect(a.duration).toBe(260));
    expect(Math.max(...asked.map((a) => a.delay + a.duration))).toBeLessThan(700);
  });

  it("the rows are buttons with their names from the first frame", async () => {
    const onPay = jest.fn();
    const onOpenPlan = jest.fn();
    await render(<PaymentsSection runway={run(five)} upcoming={listed(five)} today={TODAY} onPay={onPay} onOpenPlan={onOpenPlan} entrance={1} />);
    await fireEvent.press(screen.getByRole("button", { name: "Квартплата, завтра, 17\u00A0000\u00A0₴: отметить оплату" }));
    expect(onPay).toHaveBeenCalledWith("1");
    await fireEvent.press(screen.getByRole("button", { name: "Ещё 2 · 3\u00A0500\u00A0₴" }));
    expect(onOpenPlan).toHaveBeenCalledTimes(1);
  });

  it("a re-render and the key going back to 0 start nothing; a new key plays again from the start", async () => {
    const props = { runway: run(three), upcoming: listed(three), today: TODAY };
    const { rerender } = await render(<PaymentsSection {...props} entrance={1} />);
    expect(motion.asked()).toHaveLength(3);
    await rerender(<PaymentsSection {...props} entrance={1} />);
    await rerender(<PaymentsSection {...props} entrance={0} />);
    expect(motion.asked()).toHaveLength(3);
    await rerender(<PaymentsSection {...props} entrance={2} />);
    expect(motion.asked()).toHaveLength(6);
    expect(opacity("1")).toBe(0);
  });

  it("a section first drawn with no key (a payment appeared later) does not play", async () => {
    const { rerender } = await render(<PaymentsSection runway={run([])} upcoming={[]} today={TODAY} entrance={0} />);
    await rerender(<PaymentsSection runway={run(three)} upcoming={listed(three)} today={TODAY} entrance={0} />);
    expect(opacity("1")).toBe(1);
    expect(motion.asked()).toEqual([]);
  });
});
