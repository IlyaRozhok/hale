import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import type { CapitalDto, TodayDto } from "@hale/contracts";
import { Today } from "./Today";
import { capitalDayFixture, fakeApi, renderWith, todayFixture } from "../testing";

jest.mock("../metal", () => {
  const { View } = require("react-native");
  return { LimitArc: () => <View testID="limit-visual" /> };
});
jest.mock("@react-native-community/slider", () => {
  const React = require("react");
  return { __esModule: true, default: (props: object) => React.createElement("Slider", props) };
});

const { color, radius, touchMin } = tokens;
const noop = () => undefined;
type Question = TodayDto["questions"][number];

const USDC_ARRIVED: Question = { id: "usdc_arrived:12", kind: "usdc_arrived", text: "Пришло на Binance?", expectedAmount: 270_000 };
const USDC_MATCH: Question = { id: "usdc_match:12:34", kind: "usdc_match", text: "Пришло 120 000 ₴ (05.11). Это вывод с Binance?" };
const CASH_SOURCE: Question = { id: "cash_source:42:7", kind: "cash_source", text: "Внесено 2 000 ₴ (10.11). Откуда наличные?" };
const CASH_CARD: Question = { id: "cash_card:43", kind: "cash_card", text: "Перевод 15 600 ₴ на карту ··4563 (9 ноя). Это снятие наличных?" };
const PAYMENT_PAID: Question = { id: "payment_paid:7:91", kind: "payment_paid", text: "Это оплата «Аренда» 17 000 ₴?", detail: "Іван П. · 01.11 · срок платежа 02.11" };
const INCOME_DATE: Question = { id: "income_date:5", kind: "income_date", text: "Когда ожидается следующий доход?" };
const RECIPIENT: Question = { id: "recipient_label:0123456789abcdef", kind: "recipient_label", text: "Иван: 3 перевода, 2 500 ₴", subject: "Иван" };

const FAILED = "Не удалось сохранить. Попробуйте ещё раз.";
const EMPTY = "На сегодня всё";

const show = async (questions: Question[], over: Parameters<typeof fakeApi>[0] = {}, today: Partial<TodayDto> = {}) => {
  const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions, ...today })), ...over });
  await renderWith(<Today onOpenActivity={noop} />, api);
  await screen.findByText("Сегодня можно");
  return api;
};
const feed = () => within(screen.getByTestId("for-you"));
const cards = () => screen.queryAllByTestId("for-you-card");
/** The answers on a card, in their order. */
const answersOf = (card: ReturnType<typeof cards>[number]) => within(card).getAllByRole("button").map((b) => (within(b).getByText(/./).props.children as string).replace(/\s+/g, " "));
const styleOf = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
/** Everything drawn, in its order on the screen: each node's testID and each text. */
const drawnOrder = (): string[] => {
  const walk = (node: unknown): string[] => {
    if (typeof node === "string") return [node];
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node || typeof node !== "object") return [];
    const { props, children } = node as { props?: { testID?: string }; children?: unknown[] | null };
    return [...(props?.testID ? [props.testID] : []), ...(children ?? []).flatMap(walk)];
  };
  return walk(screen.toJSON());
};

describe("«Для вас» on «Сегодня» (СБ6)", () => {
  describe("a card for each kind of question, with its answers", () => {
    for (const [name, question, answers] of [
      ["an arrival on Binance", USDC_ARRIVED, ["Да, 2 700 $", "Пришло другое"]],
      ["an arrival on Binance from an older server", { ...USDC_ARRIVED, expectedAmount: undefined }, ["Да, пришло"]],
      ["a credit that may be from Binance", USDC_MATCH, ["Да, вывод с Binance", "Нет"]],
      ["cash put on the card", CASH_SOURCE, ["Из моих наличных", "Вывод с Binance", "Другое"]],
      ["cash put on the card with no income to match", { ...CASH_SOURCE, id: "cash_source:42:0" }, ["Из моих наличных", "Другое"]],
      ["a transfer to the owner's other card", CASH_CARD, ["Да", "Да, часть", "Нет"]],
      ["an operation that may have paid a payment", PAYMENT_PAID, ["Да", "Нет"]],
      ["the date of the next income", INCOME_DATE, ["Через 3 дня", "Через неделю", "Через 2 недели"]],
      ["a transfer's recipient", RECIPIENT, ["Ответить"]],
    ] as const) {
      it(`${name}: the server's text and ${answers.join(" / ")}`, async () => {
        await show([question]);
        expect(cards()).toHaveLength(1);
        expect(within(cards()[0]!).getByText(question.text)).toBeTruthy();
        expect(answersOf(cards()[0]!)).toEqual(answers);
        // The list of questions is not open: the card stands on the screen itself.
        expect(screen.queryByText("Вопросы")).toBeNull();
      });
    }

    it("a payment question names the operation under its text", async () => {
      await show([PAYMENT_PAID]);
      expect(feed().getByText("Іван П. · 01.11 · срок платежа 02.11")).toBeTruthy();
    });

    it("a recipient's card does not ask to press the card itself: that opens the list", async () => {
      await show([RECIPIENT]);
      expect(feed().queryByText(/Нажмите, чтобы ответить/)).toBeNull();
    });

    it("a question that cannot be answered on a card is its text alone, and opens the list", async () => {
      await show([{ ...PAYMENT_PAID, id: "payment_paid:7" }]);
      expect(within(cards()[0]!).queryAllByRole("button")).toHaveLength(0);
      await fireEvent.press(feed().getByText(PAYMENT_PAID.text));
      expect(await screen.findByText("Вопросы")).toBeTruthy();
    });
  });

  describe("the look", () => {
    it("the header says «Для вас» and the number of questions", async () => {
      await show([USDC_ARRIVED, PAYMENT_PAID]);
      expect(feed().getByText("Для вас")).toBeTruthy();
      const count = feed().getByTestId("for-you-count");
      expect(within(count).getByText("2")).toBeTruthy();
      expect(styleOf(count).backgroundColor).toBe(color.accent.signalSoft);
      expect(styleOf(within(count).getByText("2")).color).toBe(color.accent.signal);
    });

    it("a card is a solid surface with the card's corner, and its first answer is the main one", async () => {
      await show([CASH_SOURCE]);
      const surface = screen.getByTestId("for-you-surface");
      expect(styleOf(surface)).toMatchObject({ backgroundColor: color.card.fill, borderRadius: radius.card });
      const [first, second, third] = within(cards()[0]!).getAllByRole("button");
      expect(styleOf(first!).backgroundColor).toBe(color.accent.default);
      expect(styleOf(second!).backgroundColor).toBe(color.surface.overlay);
      expect(styleOf(third!).backgroundColor).toBe(color.surface.overlay);
      expect(styleOf(within(second!).getByText("Вывод с Binance")).color).toBe(color.fg.default);
      for (const b of [first!, second!, third!]) expect(styleOf(b).minHeight).toBeGreaterThanOrEqual(touchMin);
    });

    it("in the list of questions every answer stays the main colour, as before", async () => {
      await show([CASH_SOURCE]);
      await fireEvent.press(screen.getByRole("button", { name: "Вопросы: 1" }));
      const list = within(await screen.findByTestId("sheet-panel"));
      for (const b of list.getAllByRole("button", { name: /Из моих наличных|Вывод с Binance|Другое/ })) expect(styleOf(b).backgroundColor).toBe(color.accent.default);
      expect(list.queryByTestId("for-you-surface")).toBeNull();
    });
  });

  describe("no more than three at once", () => {
    const five = [USDC_ARRIVED, PAYMENT_PAID, CASH_SOURCE, INCOME_DATE, RECIPIENT];

    it("the first three of the server's order are shown; the header and the bell count them all", async () => {
      await show(five);
      expect(cards()).toHaveLength(3);
      expect(cards().map((c, i) => within(c).queryByText(five[i]!.text) !== null)).toEqual([true, true, true]);
      expect(feed().queryByText(INCOME_DATE.text)).toBeNull();
      expect(within(feed().getByTestId("for-you-count")).getByText("5")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Вопросы: 5" })).toBeTruthy();
    });

    it("an answered card gives its place to the next question", async () => {
      const api = await show(five);
      await fireEvent.press(feed().getByRole("button", { name: "Из моих наличных" }));
      await waitFor(() => expect(api.depositFromWallet).toHaveBeenCalledWith(42));
      await waitFor(() => expect(feed().queryByText(CASH_SOURCE.text)).toBeNull());
      expect(cards()).toHaveLength(3);
      expect(within(cards()[2]!).getByText(INCOME_DATE.text)).toBeTruthy();
      expect(within(feed().getByTestId("for-you-count")).getByText("4")).toBeTruthy();
    });
  });

  describe("an answer in one touch", () => {
    for (const [name, question, button, called] of [
      ["the expected arrival", USDC_ARRIVED, "Да, 2 700 $", (api: ReturnType<typeof fakeApi>) => expect(api.confirmIncome.mock.calls[0]).toEqual([12])],
      ["a credit from Binance", USDC_MATCH, "Да, вывод с Binance", (api: ReturnType<typeof fakeApi>) => expect(api.matchUsdc).toHaveBeenCalledWith(12, 34)],
      ["a credit not from Binance", USDC_MATCH, "Нет", (api: ReturnType<typeof fakeApi>) => expect(api.dismissUsdcMatch).toHaveBeenCalledWith(34)],
      ["cash from the wallet", CASH_SOURCE, "Из моих наличных", (api: ReturnType<typeof fakeApi>) => expect(api.depositFromWallet).toHaveBeenCalledWith(42)],
      ["cash taken, all of it", CASH_CARD, "Да", (api: ReturnType<typeof fakeApi>) => expect(api.answerCashCard).toHaveBeenCalledWith(43, { answer: "yes" })],
      ["cash not taken", CASH_CARD, "Нет", (api: ReturnType<typeof fakeApi>) => expect(api.answerCashCard).toHaveBeenCalledWith(43, { answer: "no" })],
      ["a payment paid", PAYMENT_PAID, "Да", (api: ReturnType<typeof fakeApi>) => expect(api.payWith).toHaveBeenCalledWith(7, [91])],
      ["a payment not paid by it", PAYMENT_PAID, "Нет", (api: ReturnType<typeof fakeApi>) => expect(api.dismissPaymentMatch).toHaveBeenCalledWith(7, 91)],
      ["the income in a week", INCOME_DATE, "Через неделю", (api: ReturnType<typeof fakeApi>) => expect(api.setIncomeDate).toHaveBeenCalledWith(5, "2026-11-09")],
    ] as const) {
      it(`${name}: «${button}» is sent and the card goes away`, async () => {
        const api = await show([question, RECIPIENT]);
        await fireEvent.press(within(cards()[0]!).getByRole("button", { name: button }));
        await waitFor(() => called(api));
        await waitFor(() => expect(feed().queryByText(question.text)).toBeNull());
        expect(cards()).toHaveLength(1);
        // No list was opened on the way.
        expect(screen.queryByText("Вопросы")).toBeNull();
      });
    }

    it("the last answer leaves «На сегодня всё» in the feed's place", async () => {
      const api = await show([PAYMENT_PAID]);
      expect(screen.queryByText(EMPTY)).toBeNull();
      await fireEvent.press(feed().getByRole("button", { name: "Да" }));
      await waitFor(() => expect(api.payWith).toHaveBeenCalled());
      expect(await screen.findByText(EMPTY)).toBeTruthy();
      expect(screen.queryByText("Для вас")).toBeNull();
      expect(cards()).toHaveLength(0);
    });
  });

  describe("an answer that was not saved", () => {
    it("the card stays and says so; the same answer can be given again", async () => {
      const payWith = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
      await show([PAYMENT_PAID], { payWith });
      await fireEvent.press(feed().getByRole("button", { name: "Да" }));
      expect(await feed().findByText(FAILED)).toBeTruthy();
      expect(styleOf(feed().getByText(FAILED)).color).toBe(color.status.danger);
      expect(feed().getByText(PAYMENT_PAID.text)).toBeTruthy();
      expect(feed().getByText(PAYMENT_PAID.detail!)).toBeTruthy();
      expect(within(feed().getByTestId("for-you-count")).getByText("1")).toBeTruthy();
      expect(screen.queryByText(EMPTY)).toBeNull();

      await fireEvent.press(feed().getByRole("button", { name: "Да" }));
      await waitFor(() => expect(payWith).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(EMPTY)).toBeTruthy();
      expect(screen.queryByText(FAILED)).toBeNull();
    });

    it("the list of questions says the same about that card", async () => {
      const payWith = jest.fn().mockRejectedValueOnce(new Error("offline"));
      await show([PAYMENT_PAID], { payWith });
      await fireEvent.press(feed().getByRole("button", { name: "Да" }));
      await feed().findByText(FAILED);
      await fireEvent.press(screen.getByRole("button", { name: "Вопросы: 1" }));
      expect(within(await screen.findByTestId("sheet-panel")).getByText(FAILED)).toBeTruthy();
    });
  });

  describe("an answer that needs a form", () => {
    it("«Пришло другое» asks how much came; saved, the card goes away", async () => {
      const api = await show([USDC_ARRIVED, RECIPIENT]);
      await fireEvent.press(feed().getByRole("button", { name: "Пришло другое" }));
      expect(await screen.findByText("Сколько пришло на Binance?")).toBeTruthy();
      expect(api.confirmIncome).not.toHaveBeenCalled();
      // The form stands alone, not on top of the list of questions.
      expect(screen.queryByText("Вопросы")).toBeNull();
      await fireEvent.changeText(screen.getByLabelText("Пришло, $"), "2600");
      await fireEvent.press(screen.getByRole("button", { name: "Сохранить" }));
      await waitFor(() => expect(api.confirmIncome).toHaveBeenCalledWith(12, 260_000));
      await waitFor(() => expect(screen.queryByText("Сколько пришло на Binance?")).toBeNull());
      await waitFor(() => expect(feed().queryByText(USDC_ARRIVED.text)).toBeNull());
      expect(cards()).toHaveLength(1);
    });

    it("«Пришло другое» closed without saving leaves the card", async () => {
      const api = await show([USDC_ARRIVED]);
      await fireEvent.press(feed().getByRole("button", { name: "Пришло другое" }));
      await screen.findByText("Сколько пришло на Binance?");
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByText("Сколько пришло на Binance?")).toBeNull());
      expect(feed().getByText(USDC_ARRIVED.text)).toBeTruthy();
      expect(api.confirmIncome).not.toHaveBeenCalled();
    });

    it("«Да, часть» opens the list of questions with that card's amount form; saved, the card goes away", async () => {
      const api = await show([PAYMENT_PAID, CASH_CARD]);
      await fireEvent.press(feed().getByRole("button", { name: "Да, часть" }));
      expect(api.answerCashCard).not.toHaveBeenCalled();
      const list = within(await screen.findByTestId("sheet-panel"));
      expect(list.getByText("Вопросы")).toBeTruthy();
      // The form is open on its own card only; the card on the screen keeps its three answers.
      const field = list.getByLabelText("Сколько снято наличными");
      expect(feed().queryByLabelText("Сколько снято наличными")).toBeNull();
      expect(feed().getByRole("button", { name: "Да, часть" })).toBeTruthy();
      expect(list.queryByRole("button", { name: "Да, часть" })).toBeNull();
      await fireEvent.changeText(field, "15000");
      await fireEvent.press(list.getByRole("button", { name: "Сохранить" }));
      await waitFor(() => expect(api.answerCashCard).toHaveBeenCalledWith(43, { answer: "part", amount: 1_500_000 }));
      await waitFor(() => expect(feed().queryByText(CASH_CARD.text)).toBeNull());
      expect(feed().getByText(PAYMENT_PAID.text)).toBeTruthy();
    });

    it("the list opened by the bell afterwards starts that card afresh", async () => {
      await show([CASH_CARD]);
      await fireEvent.press(feed().getByRole("button", { name: "Да, часть" }));
      await screen.findByLabelText("Сколько снято наличными");
      await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
      await fireEvent.press(screen.getByRole("button", { name: "Вопросы: 1" }));
      const list = within(await screen.findByTestId("sheet-panel"));
      expect(list.getByRole("button", { name: "Да, часть" })).toBeTruthy();
      expect(list.queryByLabelText("Сколько снято наличными")).toBeNull();
    });

    it("«Ответить» opens the recipient's sheet; labelled, the card goes away", async () => {
      const api = await show([RECIPIENT, PAYMENT_PAID]);
      await fireEvent.press(feed().getByRole("button", { name: "Ответить" }));
      expect(await screen.findByText("Что это за перевод?")).toBeTruthy();
      expect(await screen.findByText("Иван · 5 переводов, 1 000 ₴")).toBeTruthy();
      expect(screen.queryByText("Вопросы")).toBeNull();
      await fireEvent.press(screen.getByRole("button", { name: "Ещё" }));
      await fireEvent.press(screen.getByRole("button", { name: "Разовая помощь или подарок" }));
      await waitFor(() => expect(api.labelRecipient).toHaveBeenCalledWith("0123456789abcdef", "one_off"));
      await waitFor(() => expect(feed().queryByText(RECIPIENT.text)).toBeNull());
      await waitFor(() => expect(screen.queryByText("Что это за перевод?")).toBeNull());
      expect(feed().getByText(PAYMENT_PAID.text)).toBeTruthy();
    });
  });

  describe("the card itself", () => {
    it("a press on it opens the list of questions, and sends no answer", async () => {
      const api = await show([PAYMENT_PAID, USDC_MATCH]);
      await fireEvent.press(feed().getByText(USDC_MATCH.text));
      const list = within(await screen.findByTestId("sheet-panel"));
      expect(list.getByText("Вопросы")).toBeTruthy();
      expect(list.getByText(PAYMENT_PAID.text)).toBeTruthy();
      expect(list.getByText(USDC_MATCH.text)).toBeTruthy();
      expect(api.matchUsdc).not.toHaveBeenCalled();
      expect(api.dismissUsdcMatch).not.toHaveBeenCalled();
    });

    it("the bell still opens the same list", async () => {
      await show([PAYMENT_PAID]);
      await fireEvent.press(screen.getByRole("button", { name: "Вопросы: 1" }));
      expect(within(await screen.findByTestId("sheet-panel")).getByText(PAYMENT_PAID.text)).toBeTruthy();
    });

    it("an answer given in the list takes the card off the screen too", async () => {
      const api = await show([PAYMENT_PAID, USDC_MATCH]);
      await fireEvent.press(screen.getByRole("button", { name: "Вопросы: 2" }));
      const list = within(await screen.findByTestId("sheet-panel"));
      await fireEvent.press(list.getByRole("button", { name: "Да" }));
      await waitFor(() => expect(api.payWith).toHaveBeenCalledWith(7, [91]));
      await waitFor(() => expect(feed().queryByText(PAYMENT_PAID.text)).toBeNull());
      expect(feed().getByText(USDC_MATCH.text)).toBeTruthy();
    });
  });

  describe("no questions", () => {
    it("the line «На сегодня всё» stands in the feed's place: plain text, no header, no card", async () => {
      await show([]);
      const line = screen.getByText(EMPTY);
      expect(styleOf(line).color).toBe(color.fg.muted);
      expect(screen.queryByText("Для вас")).toBeNull();
      expect(screen.queryByTestId("for-you-count")).toBeNull();
      expect(screen.queryByTestId("for-you-surface")).toBeNull();
      expect(cards()).toHaveLength(0);
    });

    it("a date question that cannot be answered is not a card either", async () => {
      await show([{ ...INCOME_DATE, id: "income_date" }]);
      expect(screen.getByText(EMPTY)).toBeTruthy();
    });
  });

  describe("the phrase of the day", () => {
    it("does not repeat the number of questions while the feed is on the screen", async () => {
      await show([PAYMENT_PAID, USDC_MATCH]);
      expect(screen.queryByTestId("day-phrase")).toBeNull();
      expect(screen.queryByText(/жд[её]т ответа|ждут ответа/)).toBeNull();
    });

    it("still says what else the day asks for", async () => {
      const upcoming = [{ id: "1", name: "Квартплата", amount: 1_700_000, dueOn: "2026-10-28", kind: "obligation", currency: "UAH" }];
      await show([PAYMENT_PAID], {}, { upcoming });
      expect(within(screen.getByTestId("day-phrase")).getByText("Квартплата ждёт с 28 окт. Отметьте, если уже оплачено.")).toBeTruthy();
      expect(cards()).toHaveLength(1);
    });
  });

  describe("where the feed stands", () => {
    const badCases = [{ id: "low:1", text: "Заметка о деньгах." }];

    it("with the limit's arc and the tabs: under the panel and the notes, the last thing on the screen", async () => {
      await show([PAYMENT_PAID], {}, { badCases });
      const order = drawnOrder();
      const at = (what: string) => {
        expect(order).toContain(what);
        return order.indexOf(what);
      };
      expect(at("limit-visual")).toBeLessThan(at("for-you"));
      expect(at("До дохода")).toBeLessThan(at("for-you"));
      expect(at("Заметка о деньгах.")).toBeLessThan(at("for-you"));
      expect(order.slice(at("for-you")).filter((id) => id === "day-phrase")).toEqual([]);
    });

    it("on the capital screen: under the rows and the notes", async () => {
      const days = [capitalDayFixture("2026-10-03", 20_420_000), capitalDayFixture("2026-11-02", 21_240_000)];
      const capital = jest.fn(async (from: string, to: string): Promise<CapitalDto | null> => ({ days: days.filter((d) => d.date >= from && d.date <= to) }));
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID], badCases })), capital });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await screen.findByTestId("capital-row-until");
      const order = drawnOrder();
      expect(order.indexOf("capital-row-until")).toBeLessThan(order.indexOf("for-you"));
      expect(order.indexOf("Заметка о деньгах.")).toBeLessThan(order.indexOf("for-you"));
      expect(order.lastIndexOf("capital-row-until")).toBeLessThan(order.indexOf("for-you"));
      expect(feed().getByText(PAYMENT_PAID.text)).toBeTruthy();
    });

    it("the empty line stands in the same place", async () => {
      await show([], {}, { badCases });
      const order = drawnOrder();
      expect(order.indexOf("Заметка о деньгах.")).toBeLessThan(order.indexOf(EMPTY));
      expect(order.indexOf(EMPTY)).toBe(order.length - 1);
    });

    it("before the first income there is no feed: the screen is the first launch alone", async () => {
      const api = fakeApi({ today: jest.fn(async () => todayFixture({ questions: [PAYMENT_PAID], notSetUp: true })) });
      await renderWith(<Today onOpenActivity={noop} />, api);
      await screen.findByRole("button", { name: "Вопросы: 1" });
      expect(screen.queryByTestId("for-you")).toBeNull();
      expect(screen.queryByText(EMPTY)).toBeNull();
    });
  });
});
