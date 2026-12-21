import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Alert, StyleSheet, TextInput } from "react-native";
import { tokens } from "@hale/tokens";
import { TxEditSheet } from "./TxEditSheet";
import type { CategoryDto, TransactionDto, TransactionPatch } from "@hale/contracts";
import { balanceFixture, fakeApi, holdSheetOpenings, insightsFixture, makeClient, passTime, renderWith, txFixture } from "../testing";
import { type Api, ApiError, type TransactionEdit } from "../api/client";

const noop = () => undefined;
/** 10 November, 14:32 in Kyiv (UTC+2): an exact moment, the same whatever zone the tests run in. */
const at = "2026-11-10T12:32:00Z";
const chip = (name: string) => screen.queryByRole("button", { name });
const selected = (name: string) => screen.getByRole("button", { name }).props.accessibilityState.selected;
/** The type waits behind one row (ЯМ3); the category list behind «Изменить». */
const TYPE_ROW = "Ещё: тип операции";
const openTypes = async () => fireEvent.press(await screen.findByRole("button", { name: TYPE_ROW }));
const openCategories = async () => fireEvent.press(await screen.findByRole("button", { name: "Изменить" }));
type AlertButton = { text: string; style?: string; onPress?: () => void };
/** The system question stays unanswered until a test presses one of its buttons. */
const holdAlerts = () => jest.spyOn(Alert, "alert").mockImplementation(noop);
const alertButtons = (alert: jest.SpyInstance) => alert.mock.calls.at(-1)![2] as AlertButton[];
const pressAlert = (alert: jest.SpyInstance, label: string) => alertButtons(alert).find((b) => b.text === label)!.onPress?.();

const OUT_FREQUENT = ["Трата", "Обязательный платёж", "Перевод между своими счетами", "Перевод человеку"];
const IN_FREQUENT = ["Доход", "От человека", "Перевод между своими счетами"];
const ALL = [
  "Доход", "Трата", "Обязательный платёж", "Налог", "Платёж по долгу", "Займ", "Перевод между своими счетами", "Перевод человеку", "От человека",
  "Внесение наличных", "Снятие наличных", "Взнос в цель", "Дано в долг",
];

describe("TxEditSheet header: the operation itself", () => {
  it("dates an operation near Kyiv midnight by the Kyiv day, as the list does (ЯВ5)", async () => {
    // 23:30 and 00:30 in Kyiv: the server files them under 10 and 11 November, whatever the phone's clock says.
    const late = txFixture({ amount: -42000, amountUah: -42000, occurredAt: "2026-11-10T21:30:00Z", localDate: "2026-11-10", accountKind: "black" });
    const first = await renderWith(<TxEditSheet tx={late} onClose={noop} />, fakeApi());
    expect(await screen.findByText("−420\u00A0₴ · 10 ноя, 23:30 · Чёрная карта")).toBeTruthy();
    await first.unmount();
    const early = txFixture({ amount: -42000, amountUah: -42000, occurredAt: "2026-11-10T22:30:00Z", localDate: "2026-11-11", accountKind: "black" });
    await renderWith(<TxEditSheet tx={early} onClose={noop} />, fakeApi());
    expect(await screen.findByText("−420\u00A0₴ · 11 ноя, 00:30 · Чёрная карта")).toBeTruthy();
  });

  it("says the amount, the date with the time and the account under the name", async () => {
    const tx = txFixture({ description: "SILPO KYIV UA", counterName: "Сільпо", amount: -42000, amountUah: -42000, occurredAt: at, accountKind: "black" });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Сільпо")).toBeTruthy();
    expect(screen.getByText("−420\u00A0₴ · 10 ноя, 14:32 · Чёрная карта")).toBeTruthy();
    expect(screen.queryByText("Изменить тип или категорию")).toBeNull();
  });

  it("an operation the bank still processes says so in one fact line, the old note gone (ЯМ2, ЯМ3)", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ hold: true })} onClose={noop} />, fakeApi());
    expect(await screen.findByText("В обработке у банка — сумма может немного измениться")).toBeTruthy();
    expect(screen.queryByText(/Банк ещё проводит/)).toBeNull();
  });

  it("a settled operation, or one from an older server without the field, has no such line", async () => {
    const tx = txFixture();
    delete (tx as Partial<typeof tx>).hold;
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText(/В обработке у банка/)).toBeNull();
  });

  it("shows the bank's text when the name on top is the counterparty's", async () => {
    const tx = txFixture({ description: "SILPO KYIV UA", counterName: "Сільпо" });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("SILPO KYIV UA")).toBeTruthy();
  });

  it("does not repeat the bank's text when it is the name already", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ description: "Кофейня", counterName: null })} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.getAllByText("Кофейня")).toHaveLength(1);
  });

  it("a transfer to a masked card number is headed in words, the number not repeated under it (Я3)", async () => {
    const tx = txFixture({ description: "545708****4563", type: "own_transfer", category: "own", amount: -1_560_000, amountUah: -1_560_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Перевод на карту ··4563")).toBeTruthy();
    expect(screen.queryByText("545708****4563")).toBeNull();
  });

  it("an empty bank text under a name leaves no blank line", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ description: "", counterName: "Сільпо" })} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryAllByText("")).toHaveLength(0);
  });

  it("an account it has no name for leaves no loose separator", async () => {
    const tx = txFixture({ amount: -42000, amountUah: -42000, occurredAt: at, accountKind: "something_new" });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("−420\u00A0₴ · 10 ноя, 14:32")).toBeTruthy();
  });

  it("money coming in carries a plus, as in the list", async () => {
    const tx = txFixture({ type: "income", category: "income", amount: 5_000_000, amountUah: 5_000_000, occurredAt: at, accountKind: "fop" });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("+50\u00A0000\u00A0₴ · 10 ноя, 14:32 · Счёт ФОП")).toBeTruthy();
  });

  it("a foreign amount with no rate is shown in its own currency, as in the list", async () => {
    const tx = txFixture({ amount: -1000, amountUah: null, currency: "USD", occurredAt: at, accountKind: "white" });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("−10\u00A0$ · 10 ноя, 14:32 · Белая карта")).toBeTruthy();
  });
});

describe("TxEditSheet: facts first (ЯМ3)", () => {
  const HELD = "В обработке у банка — сумма может немного измениться";

  it("an operation the limit counts says so in one line with an icon", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ inLimit: true })} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Тратит лимит дня")).toBeTruthy();
    expect(screen.getByTestId("fact-icon-check")).toBeTruthy();
  });

  it("an own transfer: outside the limit, between own money", async () => {
    const tx = txFixture({ type: "own_transfer", category: "own", inLimit: false, amount: -200_000, amountUah: -200_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Не тратит лимит — между своими счетами")).toBeTruthy();
    expect(screen.getByTestId("fact-icon-transfer")).toBeTruthy();
    expect(screen.queryByText("Тратит лимит дня")).toBeNull();
  });

  it("the limit line follows the saved row after a new type, both ways", async () => {
    // The server answers an edit with the row as it is now, its `inLimit` counted again.
    const cases: [TransactionDto, string, NonNullable<TransactionDto["type"]>, string, boolean, string][] = [
      [txFixture({ id: 3, type: "spend", inLimit: true }), "Тратит лимит дня", "own_transfer", "Перевод между своими счетами", false, "Не тратит лимит — между своими счетами"],
      [
        txFixture({ id: 4, type: "obligation", category: "utilities", inLimit: false }),
        "Не тратит лимит — обязательный платёж", "spend", "Трата", true, "Тратит лимит дня",
      ],
    ];
    for (const [tx, before, type, chipName, inLimit, after] of cases) {
      const editTransaction = jest.fn(async () => ({ transaction: { ...tx, type, inLimit }, updated: 1 }));
      const { unmount } = await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi({ editTransaction }));
      expect(await screen.findByText(before)).toBeTruthy();
      await openTypes();
      await fireEvent.press(screen.getByRole("button", { name: chipName }));
      expect(await screen.findByText(after)).toBeTruthy();
      expect(screen.queryByText(before)).toBeNull();
      await unmount();
    }
  });

  it("a held operation: the bank's line above the limit's, both above the category", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ hold: true, inLimit: true })} onClose={noop} />, fakeApi());
    await screen.findByText(HELD);
    const texts = screen.getAllByText(/^(В обработке у банка — сумма может немного измениться|Тратит лимит дня|Категория)$/);
    expect(texts.map((t) => String(t.props.children))).toEqual([HELD, "Тратит лимит дня", "Категория"]);
  });

  it("a kind with no plain reason, or an older server without the fields, has no fact lines and no error", async () => {
    const income = txFixture({ type: "income", category: "income", amount: 5_000_000, amountUah: 5_000_000, inLimit: false });
    await renderWith(<TxEditSheet tx={income} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText(/лимит/)).toBeNull();
    const old = txFixture();
    delete (old as Partial<typeof old>).hold;
    delete old.inLimit;
    await renderWith(<TxEditSheet tx={old} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText(/лимит|В обработке/)).toBeNull();
    expect(screen.queryByTestId(/^fact-icon-/)).toBeNull();
  });
});

describe("TxEditSheet: the category as one chip, the list behind «Изменить» (ЯМ3)", () => {
  const LIST: CategoryDto[] = [
    { key: "cafe", name: "Кафе", icon: "coffee", system: false },
    { key: "groceries", name: "Продукты", icon: "cart", system: false },
  ];
  const cafe = txFixture({ id: 7, counterName: "Сільпо", type: "spend", category: "cafe" });

  it("shows only the chosen category and «Изменить»", async () => {
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, fakeApi({ categories: jest.fn(async () => LIST) }));
    expect(await screen.findByRole("button", { name: "Изменить" })).toBeTruthy();
    await waitFor(() => expect(selected("Кафе")).toBe(true));
    expect(chip("Продукты")).toBeNull();
    expect(chip("Новая")).toBeNull();
    expect(chip("Свернуть")).toBeNull();
  });

  it("«Изменить» opens the whole list in place with «Свернуть»; «Свернуть» folds it back and saves nothing", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST) });
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, api);
    await openCategories();
    expect(chip("Продукты")).toBeTruthy();
    expect(chip("Новая")).toBeTruthy();
    expect(chip("Изменить")).toBeNull();
    expect(selected("Кафе")).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Свернуть" }));
    expect(chip("Продукты")).toBeNull();
    expect(chip("Изменить")).toBeTruthy();
    expect(api.editTransaction).not.toHaveBeenCalled();
  });

  it("the chosen chip itself opens the list too", async () => {
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, fakeApi({ categories: jest.fn(async () => LIST) }));
    await fireEvent.press(await screen.findByRole("button", { name: "Кафе" }));
    expect(await screen.findByRole("button", { name: "Продукты" })).toBeTruthy();
    expect(chip("Свернуть")).toBeTruthy();
  });
});

describe("TxEditSheet: no category yet — five frequent ones at once (Н2)", () => {
  const LIST: CategoryDto[] = [
    { key: "cafe", name: "Кафе", icon: "coffee", system: false },
    { key: "groceries", name: "Продукты", icon: "cart", system: false },
    { key: "transport", name: "Транспорт", icon: "car", system: false },
    { key: "health", name: "Здоровье", icon: "heart", system: false },
    { key: "leisure", name: "Досуг", icon: "ticket", system: false },
    { key: "c_cat", name: "Кот", icon: "paw", system: false },
    { key: "refund", name: "Возвраты", icon: "arrowIn", system: true },
    { key: "uncategorized", name: "Без категории", icon: "circle", system: true },
  ];
  const silpo = txFixture({ id: 7, description: "SILPO KYIV UA", counterName: "Сільпо", category: "uncategorized" });
  const names = [...LIST.map((c) => c.name), "Все", "Новая"];
  const offered = () => screen.getAllByRole("button").map((b) => String(b.props.accessibilityLabel)).filter((l) => names.includes(l));
  const month = (counts: Record<string, number>) =>
    insightsFixture({ categories: Object.entries(counts).map(([category, count]) => ({ category, count, spent: 1, previousSpent: 0 })) });
  /** The categories and this month are known by the time a card is opened, as in the app. */
  const warm = (counts?: Record<string, number>) => {
    const client = makeClient();
    client.setQueryData(["categories"], LIST);
    if (counts) client.setQueryData(["insights", "current"], month(counts));
    return client;
  };
  const api = (over: Partial<Api> = {}) =>
    fakeApi({
      categories: jest.fn(async () => LIST),
      editTransaction: jest.fn(async (_id: number, patch: TransactionEdit) => ({ transaction: { ...silpo, ...patch } as TransactionDto, updated: 1 })),
      ...over,
    });

  it.each([["the server's key", "uncategorized"], ["empty", null]])("the most used stand first, then «Все» (category: %s)", async (_name, category) => {
    await renderWith(<TxEditSheet tx={{ ...silpo, category }} onClose={noop} />, api(), warm({ c_cat: 9, leisure: 4, uncategorized: 30 }));
    expect(offered()).toEqual(["Кот", "Досуг", "Кафе", "Продукты", "Транспорт", "Все"]);
    expect(chip("Изменить")).toBeNull();
    expect(selected("Кот")).toBe(false);
  });

  it("one tap saves the category for this operation, then asks «Всегда так» as before", async () => {
    const a = api({ similarCount: jest.fn(async () => 4) });
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, a, warm({ transport: 3 }));
    await fireEvent.press(screen.getByRole("button", { name: "Транспорт" }));
    await waitFor(() => expect(a.editTransaction).toHaveBeenCalledWith(7, { category: "transport", applyToSimilar: false }));
    expect(await screen.findByText("Всегда так для «Сільпо»?")).toBeTruthy();
    expect(await screen.findByText("Ещё 3 операции станут «Транспорт»")).toBeTruthy();
    expect(offered()).toEqual(["Транспорт"]);
    expect(chip("Изменить")).toBeTruthy();
  });

  it("«Все» opens the whole list with «Новая», «Свернуть» folds it back", async () => {
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api(), warm());
    await fireEvent.press(screen.getByRole("button", { name: "Все" }));
    expect(offered()).toEqual([...LIST.map((c) => c.name), "Новая"]);
    await fireEvent.press(screen.getByRole("button", { name: "Свернуть" }));
    expect(offered()).toEqual(["Кафе", "Продукты", "Транспорт", "Здоровье", "Досуг", "Все"]);
  });

  it("the chips do not wait for «Итоги», ask for nothing, and stay put when the months come", async () => {
    const a = api();
    const { client } = await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, a, warm());
    const before = offered();
    expect(before).toEqual(["Кафе", "Продукты", "Транспорт", "Здоровье", "Досуг", "Все"]);
    await act(async () => void client.setQueryData(["insights", "current"], month({ c_cat: 50 })));
    await passTime(10);
    expect(offered()).toEqual(before);
    expect(a.insights).not.toHaveBeenCalled();
  });

  it("a refusal is said, and the chips stay to be pressed again", async () => {
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api({ editTransaction: jest.fn().mockRejectedValue(new ApiError(500)) }), warm());
    await fireEvent.press(screen.getByRole("button", { name: "Кафе" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(offered()).toHaveLength(6);
  });
});

describe("TxEditSheet: the type behind one row (ЯМ3)", () => {
  it("one row names the current type; the chips wait until it is tapped", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ type: "obligation", category: "utilities" })} onClose={noop} />, fakeApi());
    const row = await screen.findByRole("button", { name: TYPE_ROW });
    expect(screen.getByText("Обязательный платёж")).toBeTruthy();
    expect(row.props.accessibilityState.expanded).toBe(false);
    expect(chip("Трата")).toBeNull();
    expect(chip("Ещё")).toBeNull();
    await fireEvent.press(row);
    expect(selected("Обязательный платёж")).toBe(true);
    expect(chip("Трата")).toBeTruthy();
    expect(chip("Ещё")).toBeTruthy();
    expect(screen.getByRole("button", { name: TYPE_ROW }).props.accessibilityState.expanded).toBe(true);
  });

  it("a row with no type says so on the right", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ type: null })} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.getByText("Не определён")).toBeTruthy();
  });
});

describe("TxEditSheet: a spend from the credit limit (A16)", () => {
  it("paid wholly from the limit: one quiet line says so", async () => {
    const tx = txFixture({ amount: -16_000, amountUah: -16_000, creditPart: 16_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Оплачено из кредитного лимита")).toBeTruthy();
  });

  it("paid partly from the limit: the line names that part", async () => {
    const tx = txFixture({ amount: -180_000, amountUah: -180_000, creditPart: 110_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("1\u00A0100\u00A0₴ — из кредитного лимита")).toBeTruthy();
    expect(screen.queryByText("Оплачено из кредитного лимита")).toBeNull();
  });

  it("a credit part that rounds to 0 ₴ draws no line", async () => {
    const tx = txFixture({ amount: -10_030, amountUah: -10_030, creditPart: 30 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText(/кредитного лимита/)).toBeNull();
  });

  it("a credit part that rounds to the whole shown amount reads as wholly from the limit", async () => {
    const tx = txFixture({ amount: -16_100, amountUah: -16_100, creditPart: 16_050 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Оплачено из кредитного лимита")).toBeTruthy();
    expect(screen.queryByText("161\u00A0₴ — из кредитного лимита")).toBeNull();
  });

  it("own money or an old row: no line", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ creditPart: null })} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText(/кредитного лимита/)).toBeNull();
  });

  it("an older server without the field: no line", async () => {
    const tx = txFixture();
    delete tx.creditPart;
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText(/кредитного лимита/)).toBeNull();
  });
});

describe("TxEditSheet types: the frequent ones and «Ещё»", () => {
  it("money going out: four frequent types, the rest are hidden", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ type: "spend" })} onClose={noop} />, fakeApi());
    await openTypes();
    for (const name of OUT_FREQUENT) expect(chip(name)).toBeTruthy();
    for (const name of ALL.filter((t) => !OUT_FREQUENT.includes(t))) expect(chip(name)).toBeNull();
    expect(selected("Трата")).toBe(true);
    expect(chip("Ещё")).toBeTruthy();
  });

  it("money coming in: three frequent types, the rest are hidden", async () => {
    const tx = txFixture({ type: "income", category: "income", amount: 5_000_000, amountUah: 5_000_000 });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    await openTypes();
    for (const name of IN_FREQUENT) expect(chip(name)).toBeTruthy();
    for (const name of ALL.filter((t) => !IN_FREQUENT.includes(t))) expect(chip(name)).toBeNull();
    expect(selected("Доход")).toBe(true);
    expect(chip("Ещё")).toBeTruthy();
  });

  it("«Ещё» opens the other types in place and saves nothing", async () => {
    const api = fakeApi();
    await renderWith(<TxEditSheet tx={txFixture({ type: "spend" })} onClose={noop} />, api);
    await openTypes();
    await fireEvent.press(await screen.findByRole("button", { name: "Ещё" }));
    for (const name of ALL) expect(chip(name)).toBeTruthy();
    expect(chip("Ещё")).toBeNull();
    expect(api.editTransaction).not.toHaveBeenCalled();
    // The frequent ones stay in front, the others follow in their usual order.
    const order = screen.getAllByRole("button").map((b) => String(b.props.accessibilityLabel)).filter((l) => ALL.includes(l));
    expect(order).toEqual([...OUT_FREQUENT, ...ALL.filter((t) => !OUT_FREQUENT.includes(t))]);
  });

  it("a type from under «Ещё» is saved in one tap once it is shown", async () => {
    const api = fakeApi();
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={txFixture({ id: 9, type: "spend" })} onClose={onClose} />, api);
    await openTypes();
    await fireEvent.press(await screen.findByRole("button", { name: "Ещё" }));
    await fireEvent.press(screen.getByRole("button", { name: "Налог" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(9, { type: "tax", applyToSimilar: false }));
    // Saved for this operation; the sheet stays to ask about the similar ones.
    expect(await screen.findByText("Всегда так для «Кофейня»?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a rare type the row already has is in sight and selected without «Ещё»", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ type: "debt_payment", category: "debt" })} onClose={noop} />, fakeApi());
    await openTypes();
    expect(selected("Платёж по долгу")).toBe(true);
    for (const name of OUT_FREQUENT) expect(selected(name)).toBe(false);
    expect(chip("Налог")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Ещё" }));
    expect(screen.getAllByRole("button", { name: "Платёж по долгу" })).toHaveLength(1);
    expect(chip("Налог")).toBeTruthy();
  });

  it("a row with no type yet has nothing selected", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ type: null })} onClose={noop} />, fakeApi());
    await openTypes();
    for (const name of OUT_FREQUENT) expect(selected(name)).toBe(false);
    expect(chip("Не определён")).toBeNull();
  });

  it("a type this app does not know yet draws no empty selected chip", async () => {
    const tx = txFixture({ type: "something_new" as never });
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
    await openTypes();
    for (const name of OUT_FREQUENT) expect(selected(name)).toBe(false);
    expect(screen.queryAllByRole("button", { name: "" })).toHaveLength(0);
    await fireEvent.press(screen.getByRole("button", { name: "Ещё" }));
    for (const name of ALL) expect(selected(name)).toBe(false);
    expect(screen.queryAllByRole("button", { name: "" })).toHaveLength(0);
  });
});

describe("TxEditSheet: categories from the server and «Всегда так» (В5)", () => {
  const LIST: CategoryDto[] = [
    { key: "cafe", name: "Кафе", icon: "coffee", system: false },
    { key: "groceries", name: "Продукты", icon: "cart", system: false },
    { key: "c_cat", name: "Кот", icon: "paw", system: false },
    { key: "refund", name: "Возвраты", icon: "arrowIn", system: true },
    { key: "uncategorized", name: "Без категории", icon: "circle", system: true },
  ];
  /** The server applies the patch to the row it was given. */
  const editing = (base: TransactionDto) =>
    jest.fn(async (_id: number, patch: Partial<TransactionDto>) => ({ transaction: { ...base, ...patch }, updated: 1 }));
  const silpo = txFixture({ id: 7, description: "SILPO KYIV UA", counterName: "Сільпо", type: "spend", category: "cafe" });
  const labels = () => screen.getAllByRole("button").map((b) => String(b.props.accessibilityLabel));

  it("offers the server's categories in its order, then «Новая»; no switch any more", async () => {
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, fakeApi({ categories: jest.fn(async () => LIST) }));
    await openCategories();
    await screen.findByRole("button", { name: "Кот" });
    const shown = labels().filter((l) => [...LIST.map((c) => c.name), "Новая"].includes(l));
    expect(shown).toEqual(["Кафе", "Продукты", "Кот", "Возвраты", "Без категории", "Новая"]);
    expect(selected("Кафе")).toBe(true);
    expect(screen.queryByLabelText("Применить к похожим")).toBeNull();
    expect(screen.queryByText(/Всегда так/)).toBeNull();
  });

  it("an older server: today's built-in list, and no «Новая»", async () => {
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, fakeApi({ categories: jest.fn(async () => null) }));
    await screen.findByText(TYPE_ROW);
    await waitFor(() => expect(chip("Кафе и рестораны")).toBeTruthy());
    await openCategories();
    expect(chip("Продукты")).toBeTruthy();
    expect(chip("Новая")).toBeNull();
  });

  it("a new category is saved for this operation only, then asks about the similar ones", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: editing(silpo), similarCount: jest.fn(async () => 24) });
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={silpo} onClose={onClose} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { category: "groceries", applyToSimilar: false }));
    expect(await screen.findByText("Всегда так для «Сільпо»?")).toBeTruthy();
    expect(await screen.findByText("Ещё 23 операции станут «Продукты»")).toBeTruthy();
    expect(api.similarCount).toHaveBeenCalledWith(7, undefined);
    // Saved: the list folds back to the one chosen chip (ЯМ3).
    await waitFor(() => expect(chip("Кафе")).toBeNull());
    expect(selected("Продукты")).toBe(true);
    expect(chip("Свернуть")).toBeNull();
    expect(chip("Изменить")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // The question sits between the categories and the type.
    const texts = screen.getAllByText(/^(Категория|Всегда так для «Сільпо»\?|Ещё: тип операции)$/).map((t) => String(t.props.children));
    expect(texts).toEqual(["Категория", "Всегда так для «Сільпо»?", TYPE_ROW]);
  });

  it("«Да, всегда» sends the same change for the similar ones, as the switch did, and closes", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: editing(silpo), similarCount: jest.fn(async () => 24) });
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={silpo} onClose={onClose} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Да, всегда" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenLastCalledWith(7, { category: "groceries", applyToSimilar: true }));
    expect(api.editTransaction).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("«Только эта» puts the question away and sends nothing more", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: editing(silpo) });
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={silpo} onClose={onClose} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Только эта" }));
    expect(screen.queryByText(/Всегда так/)).toBeNull();
    expect(api.editTransaction).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("with no other similar operations the question has no count line", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: editing(silpo), similarCount: jest.fn(async () => 1) });
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    expect(await screen.findByText("Всегда так для «Сільпо»?")).toBeTruthy();
    await waitFor(() => expect(api.similarCount).toHaveBeenCalled());
    expect(screen.queryByText(/^Ещё \d/)).toBeNull();
  });

  it("a new type asks the same, naming the type, and «Да, всегда» sends it for the similar ones", async () => {
    const api = fakeApi({ editTransaction: editing(silpo), similarCount: jest.fn(async () => 4) });
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api);
    await openTypes();
    await fireEvent.press(await screen.findByRole("button", { name: "Перевод между своими счетами" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { type: "own_transfer", applyToSimilar: false }));
    expect(await screen.findByText("Ещё 3 операции станут «Перевод между своими счетами»")).toBeTruthy();
    expect(api.similarCount).toHaveBeenCalledWith(7, "own_transfer");
    await fireEvent.press(screen.getByRole("button", { name: "Да, всегда" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenLastCalledWith(7, { type: "own_transfer", applyToSimilar: true }));
  });

  it("tapping the category the operation already has saves nothing and asks", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), similarCount: jest.fn(async () => 5) });
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Кафе" }));
    expect(await screen.findByText("Ещё 4 операции станут «Кафе»")).toBeTruthy();
    expect(api.editTransaction).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Да, всегда" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { category: "cafe", applyToSimilar: true }));
  });

  it("an operation with no type is changed alone: there is no rule to make, so no question", async () => {
    const untyped = { ...silpo, type: null };
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: editing(untyped) });
    await renderWith(<TxEditSheet tx={untyped} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { category: "groceries", applyToSimilar: false }));
    await waitFor(() => expect(selected("Продукты")).toBe(true));
    expect(screen.queryByText(/Всегда так/)).toBeNull();
  });

  it("a failed save says so and asks nothing", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: jest.fn(async () => Promise.reject(new Error("500"))) });
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(screen.queryByText(/Всегда так/)).toBeNull();
    expect(selected("Кафе")).toBe(true);
  });

  it("«Новая» makes a category and puts this operation in it at once", async () => {
    const created: CategoryDto = { key: "c_new", name: "Спорт", icon: "dumbbell", system: false };
    const api = fakeApi({
      categories: jest.fn(async () => LIST),
      createCategory: jest.fn(async () => created),
      editTransaction: editing(silpo),
      similarCount: jest.fn(async () => 1),
    });
    await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Новая" }));
    expect(await screen.findByText("Новая категория")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Название"), "  Спорт ");
    await fireEvent.press(screen.getByRole("radio", { name: "Значок: гантель" }));
    await fireEvent.press(screen.getByRole("button", { name: "Добавить" }));
    await waitFor(() => expect(api.createCategory).toHaveBeenCalledWith({ name: "Спорт", icon: "dumbbell" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { category: "c_new", applyToSimilar: false }));
    await waitFor(() => expect(screen.queryByText("Новая категория")).toBeNull());
    expect(await screen.findByText("Всегда так для «Сільпо»?")).toBeTruthy();
  });

  // On the phone a keyboard that rises while the form is still sliding in leaves the form off the screen, under its
  // own scrim, until the next tap — and that tap lands on the scrim and closes it. So the name is focused only once
  // the form has slid in.
  it("«Новая»: the name takes the keyboard only once the form has slid in", async () => {
    // The mock's focus is one jest.fn shared by every input, and it keeps the calls of earlier tests: a form an
    // earlier test opened may have taken focus.
    const focus = jest.spyOn(TextInput.prototype, "focus");
    focus.mockClear();
    const openings = holdSheetOpenings();
    try {
      await renderWith(<TxEditSheet tx={silpo} onClose={noop} />, fakeApi({ categories: jest.fn(async () => LIST) }));
      await openings.finish();
      await openCategories();
      await fireEvent.press(await screen.findByRole("button", { name: "Новая" }));
      const field = await screen.findByLabelText("Название");
      expect(field.props.autoFocus).toBeFalsy();
      // Still sliding in: no keyboard yet.
      expect(focus).not.toHaveBeenCalled();
      await openings.finish();
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      openings.restore();
      focus.mockRestore();
    }
  });
});


describe("TxEditSheet: «Эта покупка» — нужное или желаемое (В6)", () => {
  const LIST: CategoryDto[] = [
    { key: "cafe", name: "Кафе", icon: "coffee", system: false, want: true },
    { key: "groceries", name: "Продукты", icon: "cart", system: false, want: false },
    { key: "refund", name: "Возвраты", icon: "arrowIn", system: true, want: null },
    { key: "uncategorized", name: "Без категории", icon: "circle", system: true, want: null },
  ];
  const cafe = txFixture({ id: 7, counterName: "Сільпо", type: "spend", category: "cafe", want: true, wantOverride: null });
  const side = (name: "Нужное" | "Для себя") => screen.getByRole("button", { name });
  /** The server keeps the side it was sent; null gives the row back to its category's. */
  const keeping = (base: TransactionDto, categoryWant: boolean) =>
    jest.fn(async (_id: number, patch: TransactionEdit) => {
      const own = "want" in patch ? patch.want : (base.wantOverride ?? null);
      return { transaction: { ...base, wantOverride: own, want: own ?? categoryWant }, updated: 1 };
    });

  it("shows the side this purchase is on, with its category's usual one under it", async () => {
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, fakeApi({ categories: jest.fn(async () => LIST) }));
    expect(await screen.findByText("Эта покупка")).toBeTruthy();
    expect(side("Для себя").props.accessibilityState.selected).toBe(true);
    expect(side("Нужное").props.accessibilityState.selected).toBe(false);
    expect(screen.getByText("Для «Кафе» обычно — для себя")).toBeTruthy();
    // Between the categories and the type.
    const texts = screen.getAllByText(/^(Категория|Эта покупка|Ещё: тип операции)$/).map((t) => String(t.props.children));
    expect(texts).toEqual(["Категория", "Эта покупка", TYPE_ROW]);
    const flatStyle = StyleSheet.flatten(screen.getByTestId("want-switch").props.style) as { height?: number };
    expect(flatStyle.height).toBeGreaterThanOrEqual(tokens.touchMin);
  });

  it("the other side is saved at once, alone, and asks nothing about the similar ones", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: keeping(cafe, true) });
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={cafe} onClose={onClose} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Нужное" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { want: false }));
    await waitFor(() => expect(side("Нужное").props.accessibilityState.selected).toBe(true));
    expect(screen.getByText("Для «Кафе» обычно — для себя")).toBeTruthy();
    expect(screen.queryByText(/Всегда так/)).toBeNull();
    expect(api.similarCount).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("the category's own side gives the purchase back to it", async () => {
    const moved = { ...cafe, want: false, wantOverride: false };
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: keeping(moved, true) });
    await renderWith(<TxEditSheet tx={moved} onClose={noop} />, api);
    expect((await screen.findByRole("button", { name: "Нужное" })).props.accessibilityState.selected).toBe(true);
    await fireEvent.press(side("Для себя"));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(7, { want: null }));
    await waitFor(() => expect(side("Для себя").props.accessibilityState.selected).toBe(true));
  });

  it("the side it is already on sends nothing", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST) });
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Для себя" }));
    expect(api.editTransaction).not.toHaveBeenCalled();
  });

  it("a failed save says so and keeps the side it was on", async () => {
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction: jest.fn(async () => Promise.reject(new Error("422"))) });
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Нужное" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(side("Для себя").props.accessibilityState.selected).toBe(true);
  });

  it("a new category shows the side the server gives the purchase now, its own choice kept", async () => {
    const moved = { ...cafe, want: false, wantOverride: false };
    // The own choice stays on the row; in «Продукты» it is the category's side anyway.
    const editTransaction = jest.fn(async () => ({ transaction: { ...moved, category: "groceries", want: false }, updated: 1 }));
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction, similarCount: jest.fn(async () => 1) });
    await renderWith(<TxEditSheet tx={moved} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    expect(await screen.findByText("Для «Продукты» обычно — нужное")).toBeTruthy();
    expect(side("Нужное").props.accessibilityState.selected).toBe(true);
    expect(editTransaction).toHaveBeenCalledWith(7, { category: "groceries", applyToSimilar: false });
  });

  it("a purchase moved to a category with no side has no block", async () => {
    const editTransaction = jest.fn(async () => ({ transaction: { ...cafe, category: "uncategorized", want: null }, updated: 1 }));
    const api = fakeApi({ categories: jest.fn(async () => LIST), editTransaction });
    await renderWith(<TxEditSheet tx={cafe} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Без категории" }));
    await waitFor(() => expect(screen.queryByText("Эта покупка")).toBeNull());
  });

  it("no block for what is not a purchase, a category with no side, the cash wallet, or an older server", async () => {
    const cases: [TransactionDto, CategoryDto[] | null][] = [
      [{ ...cafe, type: "obligation", want: null }, LIST],
      [{ ...cafe, category: "refund", want: null }, LIST],
      [{ ...cafe, accountKind: "cash" }, LIST],
      [{ ...cafe, want: undefined, wantOverride: undefined }, LIST],
      [cafe, LIST.map((c) => ({ key: c.key, name: c.name, icon: c.icon, system: c.system }))],
      [cafe, null],
    ];
    for (const [tx, list] of cases) {
      const { unmount } = await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi({ categories: jest.fn(async () => list) }));
      await screen.findByText(TYPE_ROW);
      await waitFor(() => expect(screen.queryByText("Эта покупка")).toBeNull());
      await unmount();
    }
  });
});

describe("TxEditSheet: the answer to «Откуда наличные?» can be changed (Б21)", () => {
  const deposit = (cashAnswer: TransactionDto["cashAnswer"]) =>
    txFixture({ id: 12, type: "own_transfer", category: "own", amount: 2_950_000, amountUah: 2_950_000, description: "Термінал City24", cashAnswer });
  const UNTOUCHED = "Баланс Binance при смене этого ответа не изменится — если нужно, поправьте его во «Впереди».";
  const RETURNS = "Сумма, которую списал этот ответ, вернётся на Binance — если вы уже поправляли баланс руками, проверьте его после смены ответа.";

  it("shows the same three choices as the question, the current one selected", async () => {
    await renderWith(<TxEditSheet tx={deposit({ answer: "binance", canBinance: true, binanceOnChange: "returns" })} onClose={noop} />, fakeApi());
    expect(await screen.findByText("Откуда наличные")).toBeTruthy();
    expect(selected("Вывод с Binance")).toBe(true);
    expect(selected("Из моих наличных")).toBe(false);
    expect(selected("Другое")).toBe(false);
    expect(screen.getByText(RETURNS)).toBeTruthy();
    expect(screen.queryByText(UNTOUCHED)).toBeNull();
  });

  it("a new answer goes to the server and the sheet closes", async () => {
    const api = fakeApi();
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={deposit({ answer: "binance", canBinance: true, binanceOnChange: "returns" })} onClose={onClose} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Из моих наличных" }));
    await waitFor(() => expect(api.changeDepositAnswer).toHaveBeenCalledWith(12, "wallet"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.editTransaction).not.toHaveBeenCalled();
  });

  it("the answer already chosen sends nothing", async () => {
    const api = fakeApi();
    await renderWith(<TxEditSheet tx={deposit({ answer: "wallet", canBinance: true, binanceOnChange: null })} onClose={noop} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Из моих наличных" }));
    expect(api.changeDepositAnswer).not.toHaveBeenCalled();
    expect(screen.queryByText(RETURNS)).toBeNull();
    expect(screen.queryByText(UNTOUCHED)).toBeNull();
  });

  it("an answer given before the server kept it says Binance stays as it is", async () => {
    await renderWith(<TxEditSheet tx={deposit({ answer: "binance", canBinance: true, binanceOnChange: "untouched" })} onClose={noop} />, fakeApi());
    expect(await screen.findByText(UNTOUCHED)).toBeTruthy();
    expect(screen.queryByText(RETURNS)).toBeNull();
  });

  it("with no USDC income to match, Binance is not offered", async () => {
    const tx = deposit({ answer: "other", canBinance: false, binanceOnChange: null });
    await renderWith(<TxEditSheet tx={{ ...tx, type: "cash_in", category: "cash" }} onClose={noop} />, fakeApi());
    await screen.findByText("Откуда наличные");
    expect(chip("Вывод с Binance")).toBeNull();
    expect(selected("Другое")).toBe(true);
  });

  it("a failed change says so and keeps the sheet open", async () => {
    const api = fakeApi({ changeDepositAnswer: jest.fn(async () => Promise.reject(new Error("422"))) });
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={deposit({ answer: "wallet", canBinance: true, binanceOnChange: null })} onClose={onClose} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Другое" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("no block on other rows, nor from an older server", async () => {
    await renderWith(<TxEditSheet tx={txFixture({ cashAnswer: null })} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(screen.queryByText("Откуда наличные")).toBeNull();
    const old = txFixture({ type: "cash_in", amount: 100_000, amountUah: 100_000 });
    delete old.cashAnswer;
    await renderWith(<TxEditSheet tx={old} onClose={noop} />, fakeApi());
    expect(screen.queryByText("Откуда наличные")).toBeNull();
    expect(chip("Из моих наличных")).toBeNull();
  });
});

describe("TxEditSheet: the cash blocks follow the saved row (ЯВ3)", () => {
  type Type = NonNullable<TransactionDto["type"]>;
  /** The server's answer to an edit: the row as it is now, `after` saying what a new type did to it. */
  const server = (tx: TransactionDto, after: (type: Type) => Partial<TransactionDto>) => {
    let now = tx;
    return jest.fn(async (_id: number, patch: TransactionEdit) => {
      const { type, category }: Partial<TransactionPatch> = patch;
      now = { ...now, ...(category ? { category } : {}), ...(type ? { type, ...after(type) } : {}) };
      return { transaction: now, updated: 1 };
    });
  };
  const deposit = txFixture({
    id: 12, type: "own_transfer", category: "own", amount: 2_950_000, amountUah: 2_950_000, description: "Термінал City24",
    cashAnswer: { answer: "wallet", canBinance: true, binanceOnChange: null },
  });
  const transfer = txFixture({
    id: 42, type: "own_transfer", category: "own", amount: -1_560_000, amountUah: -1_560_000, description: "545708****4563",
    cashOut: 1_560_000, cashOutAnswered: true,
  });
  /** Only an own transfer out has cash taken from it; the amount given for it outlives other types. */
  const cashAs = (cashOut: number) => (type: Type) =>
    type === "own_transfer" ? { cashOut, cashOutAnswered: true } : { cashOut: null, cashOutAnswered: null };
  const TAKEN = /^Снял наличными/;
  afterEach(() => jest.restoreAllMocks());

  it("a new type undoes the answer to «Откуда наличные?»: the block goes, and does not come back with the type", async () => {
    const alert = holdAlerts();
    const editTransaction = server(deposit, () => ({ cashAnswer: null }));
    await renderWith(<TxEditSheet tx={deposit} onClose={noop} />, fakeApi({ editTransaction }));
    expect(await screen.findByText("Откуда наличные")).toBeTruthy();
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => pressAlert(alert, "Сменить"));
    await waitFor(() => expect(screen.queryByText("Откуда наличные")).toBeNull());
    expect(chip("Из моих наличных")).toBeNull();
    // The answer is gone: the type back is saved with no question.
    await fireEvent.press(screen.getByRole("button", { name: "Перевод между своими счетами" }));
    await waitFor(() => expect(selected("Перевод между своими счетами")).toBe(true));
    expect(screen.queryByText("Откуда наличные")).toBeNull();
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it("a new category alone keeps both blocks", async () => {
    for (const [tx, text] of [[deposit, "Откуда наличные"], [transfer, "Снято наличными: 15\u00A0600\u00A0₴"]] as const) {
      const editTransaction = server(tx, () => ({}));
      const { unmount } = await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi({ editTransaction }));
      expect(await screen.findByText(text)).toBeTruthy();
      await openCategories();
      await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
      expect(await screen.findByText(/^Всегда так для/)).toBeTruthy();
      expect(screen.getByText(text)).toBeTruthy();
      await unmount();
    }
  });

  it("«Снял наличными» goes with the type, and comes back with the amount saved in the card, not the one it was opened with", async () => {
    const api = fakeApi({ editTransaction: server(transfer, cashAs(1_000_000)) });
    await renderWith(<TxEditSheet tx={transfer} onClose={noop} />, api);
    expect(await screen.findByText("Снято наличными: 15\u00A0600\u00A0₴")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Изменить сумму" }));
    await fireEvent.changeText(await screen.findByLabelText("Сколько снято наличными"), "10000");
    await fireEvent.press(screen.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Снято наличными: 10\u00A0000\u00A0₴")).toBeTruthy();
    expect(api.setCardCash).toHaveBeenCalledWith(42, 1_000_000);
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Трата" }));
    await waitFor(() => expect(screen.queryByText(TAKEN)).toBeNull());
    expect(chip("Изменить сумму")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Перевод между своими счетами" }));
    expect(await screen.findByText("Снято наличными: 10\u00A0000\u00A0₴")).toBeTruthy();
  });

  it("a transfer that becomes an own one gets the block, not answered yet", async () => {
    const tx = { ...transfer, type: "person_transfer" as const, category: "transfer", cashOut: null, cashOutAnswered: null };
    const editTransaction = server(tx, () => ({ cashOut: 0, cashOutAnswered: false }));
    await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi({ editTransaction }));
    await openTypes();
    expect(chip("Изменить сумму")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Перевод между своими счетами" }));
    expect(await screen.findByRole("button", { name: "Изменить сумму" })).toBeTruthy();
    expect(screen.queryByText("Наличные не снимались")).toBeNull();
  });

  it("while the amount is being saved nothing else is, so an older row cannot replace it", async () => {
    let finish: () => void = noop;
    const wallet = { started: true, start: "2026-11-01", balance: 0 };
    const setCardCash = jest.fn(() => new Promise<typeof wallet>((resolve) => (finish = () => resolve(wallet))));
    const editTransaction = server(transfer, cashAs(1_560_000));
    await renderWith(<TxEditSheet tx={transfer} onClose={noop} />, fakeApi({ editTransaction, setCardCash }));
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Не снимались" }));
    await waitFor(() => expect(setCardCash).toHaveBeenCalledWith(42, 0));
    await waitFor(() => expect(screen.getByRole("button", { name: "Трата" }).props.accessibilityState.disabled).toBe(true));
    await fireEvent.press(screen.getByRole("button", { name: "Трата" }));
    expect(editTransaction).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(await screen.findByText("Наличные не снимались")).toBeTruthy();
  });

  it("while a type is being saved «Откуда наличные» waits: an answer given then would be lost with its block", async () => {
    let finish: () => void = noop;
    const result = { transaction: { ...deposit, type: "income" as const, cashAnswer: null }, updated: 1 };
    const editTransaction = jest.fn(() => new Promise<typeof result>((resolve) => (finish = () => resolve(result))));
    const api = fakeApi({ editTransaction });
    const alert = holdAlerts();
    await renderWith(<TxEditSheet tx={deposit} onClose={noop} />, api);
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    expect(editTransaction).not.toHaveBeenCalled();
    await act(async () => pressAlert(alert, "Сменить"));
    await waitFor(() => expect(editTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Доход" }).props.accessibilityState.disabled).toBe(true));
    for (const name of ["Вывод с Binance", "Другое"]) await fireEvent.press(screen.getByRole("button", { name }));
    expect(api.changeDepositAnswer).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByText("Откуда наличные")).toBeNull());
  });

  it("while the answer to «Откуда наличные» is being saved neither a type nor a category is; then the card closes", async () => {
    let finish: () => void = noop;
    const changeDepositAnswer = jest.fn(() => new Promise<TransactionDto>((resolve) => (finish = () => resolve(deposit))));
    const api = fakeApi({ changeDepositAnswer });
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={deposit} onClose={onClose} />, api);
    await openTypes();
    await openCategories();
    await fireEvent.press(screen.getByRole("button", { name: "Вывод с Binance" }));
    await waitFor(() => expect(changeDepositAnswer).toHaveBeenCalledWith(12, "binance"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Вывод с Binance" }).props.accessibilityState.disabled).toBe(true));
    for (const name of ["Доход", "Продукты"]) {
      await fireEvent.press(screen.getByRole("button", { name }));
      expect(api.editTransaction).not.toHaveBeenCalled();
    }
    await act(async () => finish());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("an older server that says nothing about the answers: a new type draws no block and no error", async () => {
    const old = txFixture({ id: 13, type: "cash_in", category: "cash", amount: 100_000, amountUah: 100_000 });
    await renderWith(<TxEditSheet tx={old} onClose={noop} />, fakeApi({ editTransaction: server(old, () => ({})) }));
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    await waitFor(() => expect(selected("Доход")).toBe(true));
    expect(screen.queryByText("Откуда наличные")).toBeNull();
    expect(screen.queryByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeNull();
  });
});

describe("TxEditSheet: a new type on a row with an answer to «Откуда наличные» asks first (ЯВ7)", () => {
  const answered = txFixture({
    id: 12, type: "own_transfer", category: "own", amount: 2_950_000, amountUah: 2_950_000, description: "Термінал City24",
    cashAnswer: { answer: "wallet", canBinance: true, binanceOnChange: null },
  });
  /** The server's answer to a new type: the answer undone with it. */
  const retyped = () =>
    jest.fn(async (_id: number, patch: TransactionEdit) => {
      const { type, category }: Partial<TransactionPatch> = patch;
      return { transaction: { ...answered, ...(type ? { type, cashAnswer: null } : {}), ...(category ? { category } : {}) }, updated: 1 };
    });
  afterEach(() => jest.restoreAllMocks());

  it("asks before saving, in the app's words, and «Сменить» is not painted as a danger", async () => {
    const alert = holdAlerts();
    const api = fakeApi({ editTransaction: retyped() });
    await renderWith(<TxEditSheet tx={answered} onClose={noop} />, api);
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0]!.slice(0, 2)).toEqual(["Сменить тип?", "Ответ «Откуда наличные» будет снят."]);
    expect(alertButtons(alert).map((b) => [b.text, b.style])).toEqual([["Оставить", "cancel"], ["Сменить", undefined]]);
    expect(api.editTransaction).not.toHaveBeenCalled();
    expect(selected("Перевод между своими счетами")).toBe(true);
    expect(selected("Доход")).toBe(false);
  });

  it("«Оставить» saves nothing: the type, the answer and the card stay as they were", async () => {
    const alert = holdAlerts();
    const api = fakeApi({ editTransaction: retyped() });
    const onClose = jest.fn();
    const onSaved = jest.fn();
    await renderWith(<TxEditSheet tx={answered} onClose={onClose} onSaved={onSaved} />, api);
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    await act(async () => pressAlert(alert, "Оставить"));
    expect(api.editTransaction).not.toHaveBeenCalled();
    expect(api.changeDepositAnswer).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(selected("Перевод между своими счетами")).toBe(true);
    expect(selected("Доход")).toBe(false);
    expect(screen.getByText("Откуда наличные")).toBeTruthy();
    expect(selected("Из моих наличных")).toBe(true);
    expect(screen.queryByText(/^Всегда так для/)).toBeNull();
    expect(screen.queryByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeNull();
    // Nothing is left half-chosen: the same tap asks again.
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    expect(alert).toHaveBeenCalledTimes(2);
    expect(api.editTransaction).not.toHaveBeenCalled();
  });

  it("«Сменить» saves the type for this operation alone, as a tap did before", async () => {
    const alert = holdAlerts();
    const api = fakeApi({ editTransaction: retyped() });
    await renderWith(<TxEditSheet tx={answered} onClose={noop} />, api);
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
    await act(async () => pressAlert(alert, "Сменить"));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(12, { type: "income", applyToSimilar: false }));
    expect(api.editTransaction).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(selected("Доход")).toBe(true));
    expect(screen.queryByText("Откуда наличные")).toBeNull();
    expect(await screen.findByText(/^Всегда так для/)).toBeTruthy();
  });

  it("the type it already has is no change: no question about the answer", async () => {
    const alert = holdAlerts();
    const api = fakeApi({ editTransaction: retyped() });
    await renderWith(<TxEditSheet tx={answered} onClose={noop} />, api);
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Перевод между своими счетами" }));
    expect(await screen.findByText(/^Всегда так для/)).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    expect(api.editTransaction).not.toHaveBeenCalled();
  });

  it("a new category keeps the type and the answer: saved with no question", async () => {
    const alert = holdAlerts();
    const api = fakeApi({ editTransaction: retyped() });
    await renderWith(<TxEditSheet tx={answered} onClose={noop} />, api);
    await openCategories();
    await fireEvent.press(await screen.findByRole("button", { name: "Продукты" }));
    await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(12, { category: "groceries", applyToSimilar: false }));
    expect(alert).not.toHaveBeenCalled();
    expect(screen.getByText("Откуда наличные")).toBeTruthy();
  });

  it("a row with no answer, or from an older server that does not say: a new type is saved at once", async () => {
    const alert = holdAlerts();
    const none = txFixture({ id: 13, type: "cash_in", category: "cash", amount: 100_000, amountUah: 100_000, cashAnswer: null });
    const old = { ...none };
    delete old.cashAnswer;
    for (const tx of [none, old]) {
      const api = fakeApi({ editTransaction: jest.fn(async () => ({ transaction: { ...tx, type: "income" as const }, updated: 1 })) });
      const { unmount } = await renderWith(<TxEditSheet tx={tx} onClose={noop} />, api);
      await openTypes();
      await fireEvent.press(screen.getByRole("button", { name: "Доход" }));
      await waitFor(() => expect(api.editTransaction).toHaveBeenCalledWith(13, { type: "income", applyToSimilar: false }));
      await waitFor(() => expect(selected("Доход")).toBe(true));
      await unmount();
    }
    expect(alert).not.toHaveBeenCalled();
  });
});

describe("TxEditSheet: «Обмен» in a transfer's card (О1)", () => {
  const MARK = "Отметить как обмен";
  const transfer = txFixture({
    id: 5, description: "Перевод на карту", counterName: "Олег К.", amount: -400_000, amountUah: -400_000,
    type: "person_transfer", category: "transfer", exchangeTo: null,
  });
  const SOLANA = balanceFixture({ id: 9, name: "Solana", amount: 50_000, currency: "USD", counts_as_own: false });
  const toSolana = { target: "manual" as const, balanceId: 9, name: "Solana", received: 10_000, currency: "USD", counted: true, alreadyCounted: false };
  const exchanged = { ...transfer, type: "own_transfer" as const, category: "own", inLimit: false, exchangeTo: toSolana };

  it("an outgoing transfer can be marked as an exchange: the row leads to «Что получили взамен?»", async () => {
    await renderWith(<TxEditSheet tx={transfer} onClose={noop} />, fakeApi());
    await fireEvent.press(await screen.findByRole("button", { name: MARK }));
    expect(await screen.findByText("Что получили взамен?")).toBeTruthy();
    expect(screen.getByText("Отдали 4 000 ₴ · Олег К.")).toBeTruthy();
  });

  it("while a change of the row is being saved, the row is switched off, for VoiceOver too (Н6)", async () => {
    let finish: () => void = noop;
    const result = { transaction: transfer, updated: 1 };
    const editTransaction = jest.fn(() => new Promise<typeof result>((resolve) => (finish = () => resolve(result))));
    await renderWith(<TxEditSheet tx={transfer} onClose={noop} />, fakeApi({ editTransaction }));
    expect((await screen.findByRole("button", { name: MARK })).props.accessibilityState).toEqual({ disabled: false });
    await openTypes();
    await fireEvent.press(screen.getByRole("button", { name: "Обязательный платёж" }));
    await waitFor(() => expect(editTransaction).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: MARK }).props.accessibilityState).toEqual({ disabled: true }));
    await fireEvent.press(screen.getByRole("button", { name: MARK }));
    expect(screen.queryByText("Что получили взамен?")).toBeNull();
    await act(async () => finish());
    await waitFor(() => expect(screen.getByRole("button", { name: MARK }).props.accessibilityState).toEqual({ disabled: false }));
  });

  it("saved, the card says it is an exchange and into what, and whoever opened it gets the row", async () => {
    const api = fakeApi({ manualBalances: jest.fn(async () => [SOLANA]), setExchange: jest.fn(async () => exchanged) });
    const onSaved = jest.fn();
    const onClose = jest.fn();
    await renderWith(<TxEditSheet tx={transfer} onClose={onClose} onSaved={onSaved} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: MARK }));
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    await waitFor(() => expect(api.setExchange).toHaveBeenCalledWith(5, { target: "manual", balanceId: 9, received: 10_000 }));
    expect(await screen.findByRole("button", { name: "Обмен: Solana, 100 $" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Что получили взамен?")).toBeNull());
    expect(chip(MARK)).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(exchanged);
    // The card stays: the person sees what the transfer is now.
    expect(onClose).not.toHaveBeenCalled();
  });

  it("an exchange is changed from the same row, and undone there: the card is the transfer it was", async () => {
    const api = fakeApi({ manualBalances: jest.fn(async () => [SOLANA]), undoExchange: jest.fn(async () => transfer) });
    const onSaved = jest.fn();
    await renderWith(<TxEditSheet tx={exchanged} onClose={noop} onSaved={onSaved} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: "Обмен: Solana, 100 $" }));
    expect((await screen.findByLabelText("Сколько пришло, $")).props.value).toBe("100");
    await fireEvent.press(screen.getByRole("button", { name: "Отменить обмен" }));
    await waitFor(() => expect(api.undoExchange).toHaveBeenCalledWith(5));
    expect(await screen.findByRole("button", { name: MARK })).toBeTruthy();
    expect(chip("Обмен: Solana, 100 $")).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(transfer);
  });

  it("an exchange into an account deleted since says so under the row", async () => {
    await renderWith(<TxEditSheet tx={{ ...exchanged, exchangeTo: { ...toSolana, balanceId: null, counted: false } }} onClose={noop} />, fakeApi());
    expect(await screen.findByRole("button", { name: "Обмен: Solana, 100 $" })).toBeTruthy();
    expect(screen.getByText("Этот счёт удалён: пришедшее нигде не учтено.")).toBeTruthy();
  });

  it("cash received for a transfer from before the wallet started says the wallet did not grow", async () => {
    const cash = { target: "cash" as const, balanceId: null, name: "Наличные", received: 150_000, currency: "UAH", counted: false };
    await renderWith(<TxEditSheet tx={{ ...exchanged, exchangeTo: cash }} onClose={noop} />, fakeApi());
    expect(await screen.findByRole("button", { name: "Обмен: Наличные, 1 500 ₴" })).toBeTruthy();
    expect(screen.getByText("Наличные не выросли: перевод был до начала их учёта.")).toBeTruthy();
  });

  it("a counted exchange has no such note", async () => {
    await renderWith(<TxEditSheet tx={exchanged} onClose={noop} />, fakeApi());
    await screen.findByRole("button", { name: "Обмен: Solana, 100 $" });
    expect(screen.queryByText(/удалён/)).toBeNull();
    expect(screen.queryByText(/не выросли/)).toBeNull();
  });

  it("an older server without exchanges: the card is as it was, nothing leads to a dead end", async () => {
    const old = { ...transfer };
    delete (old as Partial<typeof old>).exchangeTo;
    await renderWith(<TxEditSheet tx={old} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(chip(MARK)).toBeNull();
    expect(screen.queryByText(/Обмен/)).toBeNull();
  });

  it("is not offered for money coming in, a purchase, a wallet row or a row that paid a planned payment", async () => {
    const rows = [
      { ...transfer, amount: 400_000, amountUah: 400_000, type: "person_in" as const },
      { ...transfer, type: "spend" as const, category: "cafe" },
      { ...transfer, accountKind: "cash", manual: true },
      { ...transfer, type: "obligation" as const, paymentName: "Аренда" },
    ];
    for (const tx of rows) {
      const { unmount } = await renderWith(<TxEditSheet tx={tx} onClose={noop} />, fakeApi());
      await screen.findByText(TYPE_ROW);
      expect(chip(MARK)).toBeNull();
      await unmount();
    }
  });

  // The server refuses a transfer between the person's own accounts here (422), and nothing typed could change that.
  it("is not offered for a transfer between own accounts with no «Мой счёт» answer: it could never be saved", async () => {
    await renderWith(<TxEditSheet tx={{ ...transfer, type: "own_transfer", category: "own" }} onClose={noop} />, fakeApi());
    await screen.findByText(TYPE_ROW);
    expect(chip(MARK)).toBeNull();
    expect(screen.queryByText(/Обмен/)).toBeNull();
  });

  it("is offered for a transfer answered «Мой счёт»", async () => {
    await renderWith(<TxEditSheet tx={{ ...transfer, type: "own_transfer", category: "own", recipientLabel: "own_account" }} onClose={noop} />, fakeApi());
    expect(await screen.findByRole("button", { name: MARK })).toBeTruthy();
  });

  it("an exchange made on a transfer between own accounts keeps its row, whatever the answer", async () => {
    await renderWith(<TxEditSheet tx={{ ...exchanged, recipientLabel: null }} onClose={noop} />, fakeApi());
    expect(await screen.findByRole("button", { name: "Обмен: Solana, 100 $" })).toBeTruthy();
  });

  it("a transfer the server does not take an exchange for fails calmly inside the window, the card untouched", async () => {
    const api = fakeApi({
      manualBalances: jest.fn(async () => [SOLANA]),
      setExchange: jest.fn(async () => Promise.reject(new ApiError(422))),
    });
    const onSaved = jest.fn();
    const own = { ...transfer, type: "own_transfer" as const, category: "own", recipientLabel: "own_account" as const };
    await renderWith(<TxEditSheet tx={own} onClose={noop} onSaved={onSaved} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: MARK }));
    await fireEvent.press(await screen.findByRole("radio", { name: "Solana" }));
    await fireEvent.changeText(screen.getByLabelText("Сколько пришло, $"), "100");
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
    expect(screen.getByText("Что получили взамен?")).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
