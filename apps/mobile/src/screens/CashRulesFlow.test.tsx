import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { Alert, StyleSheet } from "react-native";
import { tokens } from "@hale/tokens";
import { Settings } from "./Settings";
import { Today } from "./Today";
import { TxEditSheet } from "../components/TxEditSheet";
import { PaymentPaidSheet } from "../components/PaymentPaidSheet";
import { fakeApi, renderWith, todayFixture, txFixture } from "../testing";
import type { RuleDto, TransactionDto } from "@hale/contracts";

jest.mock("../metal", () => {
  const { View } = require("react-native");
  return { LimitArc: () => <View testID="limit-visual" /> };
});
jest.mock("@react-native-community/slider", () => {
  const React = require("react");
  return { __esModule: true, default: (props: object) => React.createElement("Slider", props) };
});

const noop = () => undefined;
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));

describe("«Всегда так» says how many other rows change (В5)", () => {
  it("asks nothing until something is changed, then for the row's own type, or for the new type", async () => {
    const api = fakeApi({ similarCount: jest.fn(async () => 4) });
    await renderWith(<TxEditSheet tx={txFixture({ id: 7, type: "spend" })} onClose={noop} />, api);
    await screen.findByText("Ещё: тип операции");
    expect(api.similarCount).not.toHaveBeenCalled();
    // The category list waits behind «Изменить», the types behind their row (ЯМ3).
    await press("Изменить");
    await press("Продукты");
    expect(await screen.findByText("Ещё 3 операции станут «Продукты»")).toBeTruthy();
    expect(api.similarCount).toHaveBeenCalledWith(7, undefined);
    await press("Ещё: тип операции");
    await press("Обязательный платёж");
    expect(await screen.findByText("Ещё 3 операции станут «Обязательный платёж»")).toBeTruthy();
    expect(api.similarCount).toHaveBeenCalledWith(7, "obligation");
  });

  it("one other row reads in the singular", async () => {
    await renderWith(<TxEditSheet tx={txFixture()} onClose={noop} />, fakeApi({ similarCount: jest.fn(async () => 2) }));
    await press("Изменить");
    await press("Продукты");
    expect(await screen.findByText("Ещё 1 операция станет «Продукты»")).toBeTruthy();
  });
});

describe("the owner's rules in Settings", () => {
  const rules: RuleDto[] = [
    { id: 4, matchKind: "merchant", title: "видача готівки сільпо", direction: "out", type: "spend", category: null, label: null, count: 1 },
    { id: 9, matchKind: "iban", title: "Olena K", direction: "out", type: "person_transfer", category: null, label: "close_regular", count: 12 },
  ];

  it("lists what each rule matches and does, and deletes one after a confirmation", async () => {
    const api = fakeApi({ rules: jest.fn(async () => rules) });
    await renderWith(<Settings onClose={noop} />, api);
    await press("Мои правила");
    // The name starts with a capital letter when shown (Я6); what is stored and sent stays as it was.
    expect(await screen.findByText("Видача готівки сільпо")).toBeTruthy();
    expect(screen.queryByText("видача готівки сільпо")).toBeNull();
    expect(screen.getByText("Трата · 1 операция")).toBeTruthy();
    expect(screen.getByText("Olena K")).toBeTruthy();
    expect(screen.getByText(/· 12 операций$/)).toBeTruthy();
    const alert = jest.spyOn(Alert, "alert");
    await press("Удалить правило «Видача готівки сільпо»");
    expect(alert.mock.calls.at(-1)!.slice(0, 2)).toEqual([
      "Удалить правило?",
      "1 операция снова распознается автоматически. Лимит пересчитается.",
    ]);
    expect(api.deleteRule).not.toHaveBeenCalled();
    const buttons = alert.mock.calls.at(-1)![2] as { text: string; style?: string; onPress?: () => void }[];
    // A delete window says «Оставить», not «Отмена» (ЯВ18б).
    expect(buttons.find((b) => b.style === "cancel")?.text).toBe("Оставить");
    buttons.find((b) => b.text === "Удалить")!.onPress!();
    await waitFor(() => expect(api.deleteRule).toHaveBeenCalledWith(4));
  });

  it("a rule with no operations under it says so", async () => {
    const alert = jest.spyOn(Alert, "alert");
    await renderWith(<Settings onClose={noop} />, fakeApi({ rules: jest.fn(async () => [{ ...rules[0]!, count: 0 }]) }));
    await press("Мои правила");
    await press("Удалить правило «Видача готівки сільпо»");
    expect(alert.mock.calls.at(-1)![1]).toBe("Сейчас под ним нет операций.");
  });

  it("a rule with a type this app does not know reads as an undefined type, not as «undefined»", async () => {
    const unknown = { ...rules[0]!, id: 5, title: "новое правило", type: "something_new" as never };
    await renderWith(<Settings onClose={noop} />, fakeApi({ rules: jest.fn(async () => [unknown, { ...unknown, id: 6, title: "с категорией", category: "groceries" }]) }));
    await press("Мои правила");
    expect(await screen.findByText("Не определён · 1 операция")).toBeTruthy();
    expect(screen.getByText("Не определён · Продукты · 1 операция")).toBeTruthy();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it("«Удалить» is quiet, not red: red is only for going over the limit and for errors (Я6)", async () => {
    await renderWith(<Settings onClose={noop} />, fakeApi({ rules: jest.fn(async () => rules) }));
    await press("Мои правила");
    await screen.findByText("Видача готівки сільпо");
    const deletes = screen.getAllByText("Удалить");
    expect(deletes).toHaveLength(2);
    for (const d of deletes) expect(StyleSheet.flatten(d.props.style).color).toBe(tokens.color.fg.muted);
  });

  it("says when there are none", async () => {
    await renderWith(<Settings onClose={noop} />, fakeApi());
    await press("Мои правила");
    expect(await screen.findByText("Правил пока нет. Они появляются, когда после смены категории или типа вы выбираете «Да, всегда» или отвечаете, что это за перевод.")).toBeTruthy();
  });

  it("names a rule's category as the server does (В5)", async () => {
    const own = { ...rules[0]!, category: "c_cat" };
    const categories = jest.fn(async () => [{ key: "c_cat", name: "Кот", icon: "paw" as const, system: false }]);
    await renderWith(<Settings onClose={noop} />, fakeApi({ rules: jest.fn(async () => [own]), categories }));
    await press("Мои правила");
    expect(await screen.findByText("Трата · Кот · 1 операция")).toBeTruthy();
  });
});

describe("paid with chosen operations", () => {
  const payment = { id: "11", name: "Квартплата", amount: 1_700_000, dueOn: "2026-11-06", kind: "obligation", currency: "UAH" };
  const silpo = txFixture({ id: 1, description: "Видача готівки Сільпо", amount: -310_500, amountUah: -310_500, localDate: "2026-11-08", type: "cash_out" });
  const card = txFixture({ id: 2, description: "545708****4563", amount: -1_560_000, amountUah: -1_560_000, localDate: "2026-11-08", type: "own_transfer" });

  it("lists the operations that could have paid it; the chosen ones close the payment", async () => {
    const onClose = jest.fn();
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [card, silpo]) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={onClose} />, api);
    expect(await screen.findByText("Чем оплачено")).toBeTruthy();
    expect(api.paymentCandidates).toHaveBeenCalledWith(11);
    await fireEvent.press(screen.getByRole("checkbox", { name: /Видача готівки Сільпо/ }));
    await fireEvent.press(screen.getByRole("checkbox", { name: /545708\*\*\*\*4563/ }));
    expect(screen.getByText("Выбрано 18\u00A0705\u00A0₴ из 17\u00A0000\u00A0₴")).toBeTruthy();
    await press("Оплачено");
    await waitFor(() => expect(api.payWith).toHaveBeenCalledWith(11, [2, 1]));
    expect(api.markPaid).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("with nothing chosen it works as before", async () => {
    const api = fakeApi({ paymentCandidates: jest.fn(async () => [silpo]) });
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    await screen.findByText("Чем оплачено");
    await press("Оплачено");
    await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(11));
    expect(api.payWith).not.toHaveBeenCalled();
  });

  // «Сегодня» sends a foreign payment's amount already in hryvnias and keeps `currency` as a mark
  // (today.e2e: "converts upcoming foreign payments"), so the hryvnia sign here is the right one.
  it("a dollar payment arrives in hryvnias and is shown in them, with no cash offered", async () => {
    const dollar = { id: "12", name: "Ноутбук", amount: 412_500, dueOn: "2026-11-20", kind: "installment", currency: "USD" };
    const api = fakeApi({ cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 5_000_000 })) });
    await renderWith(<PaymentPaidSheet payment={dollar} today="2026-11-09" onClose={noop} />, api);
    expect(await screen.findByText("4\u00A0125\u00A0₴ · до 20 ноя")).toBeTruthy();
    await waitFor(() => expect(api.cash).toHaveBeenCalled());
    await waitFor(() => expect(api.paymentCandidates).toHaveBeenCalled());
    expect(screen.queryByText(/\$/)).toBeNull();
    expect(screen.queryByLabelText("Из моих наличных")).toBeNull();
    expect(screen.queryByText("Чем оплачено")).toBeNull();
    await press("Оплачено");
    await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(12));
  });

  it("shows no list when there is nothing to choose", async () => {
    const api = fakeApi();
    await renderWith(<PaymentPaidSheet payment={payment} today="2026-11-09" onClose={noop} />, api);
    await waitFor(() => expect(api.paymentCandidates).toHaveBeenCalled());
    expect(screen.queryByText("Чем оплачено")).toBeNull();
  });
});

describe("cash taken from the owner's card at another bank", () => {
  const question = todayFixture({
    questions: [{ id: "cash_card:42", kind: "cash_card", text: "Перевод 15\u00A0600\u00A0₴ на карту ··4563 (9 ноя). Это снятие наличных?" }],
  });
  const open = async (api: ReturnType<typeof fakeApi>) => {
    await renderWith(<Today onOpenActivity={noop} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Вопросы: / }));
  };
  // The same question also stands on the screen as a card of «Для вас» (СБ6): these tests answer it in the list.
  const list = () => within(screen.getAllByTestId("sheet-panel")[0]!);
  const pressInList = async (name: string) => fireEvent.press(await list().findByRole("button", { name }));

  it("yes", async () => {
    const api = fakeApi({ today: jest.fn(async () => question) });
    await open(api);
    await pressInList("Да");
    await waitFor(() => expect(api.answerCashCard).toHaveBeenCalledWith(42, { answer: "yes" }));
  });

  it("part: the amount taken", async () => {
    const api = fakeApi({ today: jest.fn(async () => question) });
    await open(api);
    await pressInList("Да, часть");
    await fireEvent.changeText(await list().findByLabelText("Сколько снято наличными"), "15000");
    await pressInList("Сохранить");
    await waitFor(() => expect(api.answerCashCard).toHaveBeenCalledWith(42, { answer: "part", amount: 1_500_000 }));
  });

  it("no", async () => {
    const api = fakeApi({ today: jest.fn(async () => question) });
    await open(api);
    await pressInList("Нет");
    await waitFor(() => expect(api.answerCashCard).toHaveBeenCalledWith(42, { answer: "no" }));
  });

  describe("an answer that was not saved (ЯВ10)", () => {
    const FAILED = "Не удалось сохранить. Попробуйте ещё раз.";

    it("part: the card comes back with the line and the amount typed, and a saved retry removes it", async () => {
      const answerCashCard = jest
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(undefined);
      // A second card keeps the list open, so what the retry removes is seen in the list itself.
      const two = todayFixture({
        questions: [...question.questions, { id: "income_date:7", kind: "income_date", text: "Ещё вопрос" }],
      });
      const api = fakeApi({ today: jest.fn(async () => two), answerCashCard });
      await open(api);
      expect(screen.queryByText(FAILED)).toBeNull();
      await pressInList("Да, часть");
      await fireEvent.changeText(await list().findByLabelText("Сколько снято наличными"), "15000");
      await pressInList("Сохранить");
      await waitFor(() => expect(answerCashCard).toHaveBeenCalledTimes(1));
      // The card is back on the step it was on, with the line and what was typed.
      expect(await list().findByText(FAILED)).toBeTruthy();
      expect(list().getByLabelText("Сколько снято наличными").props.value).toBe("15000");
      await pressInList("Сохранить");
      await waitFor(() => expect(answerCashCard).toHaveBeenCalledTimes(2));
      expect(answerCashCard).toHaveBeenLastCalledWith(42, { answer: "part", amount: 1_500_000 });
      await waitFor(() => expect(screen.queryByText(/Это снятие наличных\?/)).toBeNull());
      expect(list().getByText("Ещё вопрос")).toBeTruthy();
      expect(screen.queryByText(FAILED)).toBeNull();
    });

    it("without a failure, closing and reopening the list starts the card afresh", async () => {
      const api = fakeApi({ today: jest.fn(async () => question) });
      await open(api);
      await pressInList("Да, часть");
      await fireEvent.changeText(await list().findByLabelText("Сколько снято наличными"), "15000");
      await pressInList("Закрыть");
      await waitFor(() => expect(screen.queryByText("Вопросы")).toBeNull());
      await press(/^Вопросы: /);
      expect(await list().findByRole("button", { name: "Да, часть" })).toBeTruthy();
      expect(list().getByRole("button", { name: "Нет" })).toBeTruthy();
      expect(list().queryByLabelText("Сколько снято наличными")).toBeNull();
      expect(api.answerCashCard).not.toHaveBeenCalled();
    });

    it("a one-tap answer: the card comes back with the line", async () => {
      const answerCashCard = jest
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(undefined);
      const api = fakeApi({ today: jest.fn(async () => question), answerCashCard });
      await open(api);
      await pressInList("Нет");
      expect(await list().findByText(FAILED)).toBeTruthy();
      expect(list().getByText(/Это снятие наличных\?/)).toBeTruthy();
      await pressInList("Нет");
      await waitFor(() => expect(answerCashCard).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByText(/Это снятие наличных\?/)).toBeNull());
      expect(screen.queryByText(FAILED)).toBeNull();
    });
  });

  it("the operation card shows what was taken and lets it change", async () => {
    const api = fakeApi();
    const tx = txFixture({ id: 42, description: "545708****4563", type: "own_transfer", amount: -1_560_000, amountUah: -1_560_000, cashOut: 1_560_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, api);
    expect(await screen.findByText("Снято наличными: 15\u00A0600\u00A0₴")).toBeTruthy();
    await press("Изменить сумму");
    await fireEvent.changeText(await screen.findByLabelText("Сколько снято наличными"), "10000");
    await press("Сохранить");
    await waitFor(() => expect(api.setCardCash).toHaveBeenCalledWith(42, 1_000_000));
    // The open card shows the new amount at once.
    expect(await screen.findByText("Снято наличными: 10\u00A0000\u00A0₴")).toBeTruthy();
  });

  it("not taken at all", async () => {
    const api = fakeApi();
    const tx = txFixture({ id: 42, description: "545708****4563", type: "own_transfer", cashOut: 1_560_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, api);
    await press("Не снимались");
    await waitFor(() => expect(api.setCardCash).toHaveBeenCalledWith(42, 0));
  });

  describe("says «Наличные не снимались» only when that was the answer (ЯВ2)", () => {
    const transfer = (over: Partial<TransactionDto>) =>
      txFixture({ id: 42, description: "545708****4563", type: "own_transfer", amount: -1_560_000, amountUah: -1_560_000, ...over });

    it("not answered yet: no line about cash, the amount can still be given", async () => {
      const api = fakeApi();
      await renderWith(<TxEditSheet tx={transfer({ cashOut: 0, cashOutAnswered: false })} onClose={noop} />, api);
      expect(await screen.findByRole("button", { name: "Изменить сумму" })).toBeTruthy();
      expect(screen.queryByText("Наличные не снимались")).toBeNull();
      expect(screen.queryByText(/^Снял наличными/)).toBeNull();
      await press("Изменить сумму");
      await fireEvent.changeText(await screen.findByLabelText("Сколько снято наличными"), "5000");
      await press("Сохранить");
      await waitFor(() => expect(api.setCardCash).toHaveBeenCalledWith(42, 500_000));
      expect(await screen.findByText("Снято наличными: 5\u00A0000\u00A0₴")).toBeTruthy();
    });

    it("answered no", async () => {
      await renderWith(<TxEditSheet tx={transfer({ cashOut: 0, cashOutAnswered: true })} onClose={noop} />, fakeApi());
      expect(await screen.findByText("Наличные не снимались")).toBeTruthy();
    });

    it("answered yes", async () => {
      await renderWith(<TxEditSheet tx={transfer({ cashOut: 1_560_000, cashOutAnswered: true })} onClose={noop} />, fakeApi());
      expect(await screen.findByText("Снято наличными: 15\u00A0600\u00A0₴")).toBeTruthy();
      expect(screen.queryByText("Наличные не снимались")).toBeNull();
    });

    it("an older server without the field: as before", async () => {
      await renderWith(<TxEditSheet tx={transfer({ cashOut: 0 })} onClose={noop} />, fakeApi());
      expect(await screen.findByText("Наличные не снимались")).toBeTruthy();
    });
  });

  it("an ordinary row says nothing about cash", async () => {
    await renderWith(<TxEditSheet tx={txFixture()} onClose={noop} />, fakeApi());
    await screen.findByText("Ещё: тип операции");
    expect(screen.queryByText(/^Снял наличными/)).toBeNull();
  });
});
