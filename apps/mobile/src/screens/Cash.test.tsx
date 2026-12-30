import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { Alert } from "react-native";
import { Activity } from "./Activity";
import { Plan } from "./Plan";
import { Today } from "./Today";
import { MainTabs } from "../MainTabs";
import { CashSheet } from "../components/CashSheet";
import { balanceFixture, fakeApi, renderWith, todayFixture, txFixture } from "../testing";
import { kyivDate } from "../format";
import { ApiError } from "../api/client";
import { MANUAL_BALANCES_KEY } from "../api/queries";

jest.mock("../metal", () => {
  const { View } = require("react-native");
  return { LimitArc: () => <View testID="limit-visual" /> };
});

const noop = () => undefined;
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole("button", { name }));
const started = () => ({ cash: jest.fn(async () => ({ started: true, start: "2026-11-01", balance: 250_000 })) });
const notStarted = () => ({ cash: jest.fn(async () => ({ started: false, start: null, balance: 0 })) });
const manual = txFixture({ id: 5, manual: true, accountKind: "cash", description: "Рынок", amount: -30_000, amountUah: -30_000, category: "groceries", localDate: kyivDate() });

/** The tabs with «+» («Добавить»), as on every screen. */
const menu = <MainTabs />;
const openAdd = async () => fireEvent.press(await screen.findByRole("tab", { name: "Добавить" }));

describe("adding a cash operation from the menu", () => {
  it("a purchase: amount, category, save", async () => {
    const api = fakeApi(started());
    await renderWith(menu, api);
    await openAdd();
    await press("Трата");
    await fireEvent.changeText(await screen.findByLabelText("Сумма"), "300,50");
    await press("Кафе и рестораны");
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "spend", amount: 30_050, category: "cafe", date: kyivDate() }));
    await waitFor(() => expect(screen.queryByLabelText("Сумма")).toBeNull());
  });

  it("«Назад» in the form returns to the «+» menu, and «Закрыть» there closes it (ЯВ14)", async () => {
    const api = fakeApi(started());
    await renderWith(menu, api);
    await openAdd();
    await press("Трата");
    expect(await screen.findByLabelText("Сумма")).toBeTruthy();
    await press("Назад");
    expect(await screen.findByRole("button", { name: "Перевод между своими счетами" })).toBeTruthy();
    expect(screen.queryByLabelText("Сумма")).toBeNull();
    await press("Закрыть");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Перевод между своими счетами" })).toBeNull());
    expect(api.addCashOperation).not.toHaveBeenCalled();
  });

  it("other kinds need no category and keep a note", async () => {
    const api = fakeApi(started());
    await renderWith(menu, api);
    await openAdd();
    await press("Поступление");
    expect(screen.queryByRole("button", { name: "Кафе и рестораны" })).toBeNull();
    await fireEvent.changeText(await screen.findByLabelText("Сумма"), "1000");
    await fireEvent.changeText(screen.getByLabelText("Заметка"), "Вернули долг");
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "received", amount: 100_000, date: kyivDate(), note: "Вернули долг" }));
  });

  it("asks for an amount and a category before saving", async () => {
    const api = fakeApi(started());
    await renderWith(menu, api);
    await openAdd();
    await press("Трата");
    await press("Сохранить");
    expect(await screen.findByText("Введите сумму и выберите категорию.")).toBeTruthy();
    expect(api.addCashOperation).not.toHaveBeenCalled();
  });

  it("starts the wallet with the first purchase when it is not started (Д5)", async () => {
    const api = fakeApi(notStarted());
    await renderWith(menu, api);
    await openAdd();
    await press("Трата");
    await fireEvent.changeText(await screen.findByLabelText("Сколько наличных осталось?"), "2500");
    await fireEvent.changeText(screen.getByLabelText("Сумма"), "300");
    await press("Кафе и рестораны");
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "spend", amount: 30_000, category: "cafe", date: kyivDate() }));
    // 2 500 ₴ is what is left after the purchase: the wallet starts at 2 800 ₴.
    expect(api.startCash).toHaveBeenCalledWith({ amount: 280_000 });
  });
});

describe("USDC exchanged for cash (Б22)", () => {
  const exchanged = txFixture({
    id: 7, manual: true, accountKind: "cash", type: "own_transfer", category: "own", description: "Обмен USDC на наличные",
    amount: 6_543_000, amountUah: 6_543_000, localDate: kyivDate(), inLimit: false, exchange: { usdc: 140_000, rate: 46.74 },
  });
  const listed = () => ({ transactions: jest.fn(async () => ({ items: [exchanged], nextCursor: null, dayTotals: {} })), ...started() });

  // An exchange of USDC is offered in «+» only to a person who keeps USDC on Binance (Н6).
  const withBinance = () => ({ ...started(), manualBalances: jest.fn(async () => [balanceFixture()]) });

  it("a fourth kind with two amounts, a sentence that follows them, and one save", async () => {
    const api = fakeApi(withBinance());
    const { client } = await renderWith(menu, api);
    const refetched = jest.spyOn(client, "invalidateQueries");
    await openAdd();
    await press("Перевод между своими счетами");
    await press("Обмен USDC");
    expect(screen.queryByLabelText("Сумма")).toBeNull();
    expect(screen.getByText("Binance уменьшится на отданные USDC, наличных станет больше. Это перевод между своими счетами, не доход.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Сколько USDC отдано, $"), "1400");
    await fireEvent.changeText(screen.getByLabelText("Сколько получено, ₴"), "65430");
    expect(
      screen.getByText("Курс обмена 46,74\u00A0₴ за 1\u00A0$. Binance уменьшится на 1\u00A0400\u00A0$, наличных станет больше на 65\u00A0430\u00A0₴. Это перевод между своими счетами, не доход."),
    ).toBeTruthy();
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "exchange", usdc: 140_000, amount: 6_543_000, date: kyivDate() }));
    // Binance changed on the server: Plan reads it afresh.
    await waitFor(() => expect(refetched).toHaveBeenCalledWith({ queryKey: MANUAL_BALANCES_KEY }));
  });

  it("asks for both amounts before saving", async () => {
    const api = fakeApi(withBinance());
    await renderWith(menu, api);
    await openAdd();
    await press("Перевод между своими счетами");
    await press("Обмен USDC");
    await fireEvent.changeText(screen.getByLabelText("Сколько получено, ₴"), "65430");
    await press("Сохранить");
    expect(await screen.findByText("Введите, сколько USDC отдали и сколько гривен получили.")).toBeTruthy();
    expect(api.addCashOperation).not.toHaveBeenCalled();
  });

  it("shows one row in Activity: the dollars and the rate, the hryvnias, and «между своими счетами»", async () => {
    await renderWith(<Activity />, fakeApi(listed()));
    expect(await screen.findByText("Обмен USDC на наличные")).toBeTruthy();
    expect(screen.getByText("1\u00A0400\u00A0$ · курс 46,74\u00A0₴")).toBeTruthy();
    expect(screen.getByText("+65\u00A0430\u00A0₴")).toBeTruthy();
    expect(screen.getByText("между своими счетами")).toBeTruthy();
    expect(screen.queryByText("Перевод между своими счетами")).toBeNull();
  });

  it("opens with its kind and both amounts, and saves them", async () => {
    const api = fakeApi(listed());
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Обмен USDC на наличные"));
    expect((await screen.findByRole("button", { name: "Обмен USDC" })).props.accessibilityState.selected).toBe(true);
    expect(screen.getByLabelText("Сколько USDC отдано, $").props.value).toBe("1400");
    const uah = screen.getByLabelText("Сколько получено, ₴");
    expect(uah.props.value).toBe("65430");
    await fireEvent.changeText(uah, "65000");
    await press("Сохранить");
    await waitFor(() =>
      expect(api.patchCashOperation).toHaveBeenCalledWith(7, {
        kind: "exchange", usdc: 140_000, amount: 6_500_000, date: exchanged.localDate, note: "Обмен USDC на наличные",
      }),
    );
  });
});

describe("the cash question", () => {
  const question = (id: string) => todayFixture({ questions: [{ id, kind: "cash_source", text: "Внесено 2\u00A0000\u00A0₴ (10.11). Откуда наличные?" }] });
  // The same question also stands on the screen as a card of «Для вас» (СБ6): these tests answer it in the list.
  const list = () => within(screen.getAllByTestId("sheet-panel")[0]!);
  const pressInList = async (name: string) => fireEvent.press(await list().findByRole("button", { name }));

  it("from the wallet, from Binance, or other", async () => {
    const api = fakeApi({ today: jest.fn(async () => question("cash_source:42:7")) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Вопросы: / }));
    expect(list().getByRole("button", { name: "Вывод с Binance" })).toBeTruthy();
    expect(list().getByRole("button", { name: "Другое" })).toBeTruthy();
    await pressInList("Из моих наличных");
    await waitFor(() => expect(api.depositFromWallet).toHaveBeenCalledWith(42));
  });

  it("offers Binance only with a USDC income to match", async () => {
    const api = fakeApi({ today: jest.fn(async () => question("cash_source:42:0")) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Вопросы: / }));
    expect(list().queryByRole("button", { name: "Вывод с Binance" })).toBeNull();
    await pressInList("Другое");
    await waitFor(() => expect(api.dismissUsdcMatch).toHaveBeenCalledWith(42));
  });
});

describe("the wallet in Plan", () => {
  it("shows the balance, and counting less records the gap as «Пересчёт наличных», out of the day's limit (Б47 (2), ЯВ19)", async () => {
    const api = fakeApi(started());
    await renderWith(<Plan />, api);
    await press(/^Наличные/);
    expect(await screen.findByText("Наличных записано 2\u00A0500\u00A0₴, учёт с 1 ноя")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Наличных сейчас"), "2000");
    expect(screen.getByText("500\u00A0₴ запишется тратой «Пересчёт наличных» за сегодня. Лимит дня не изменится.")).toBeTruthy();
    expect(screen.queryByText(/Не записано/)).toBeNull();
    await press("Сохранить");
    await waitFor(() => expect(api.countCash).toHaveBeenCalledWith(200_000));
  });

  it("counting more only corrects the balance", async () => {
    await renderWith(<Plan />, fakeApi(started()));
    await press(/^Наличные/);
    await fireEvent.changeText(await screen.findByLabelText("Наличных сейчас"), "3000");
    expect(screen.getByText("Записанных наличных станет больше на 500\u00A0₴, лимит не изменится.")).toBeTruthy();
  });

  it("starts the wallet from the line when not started", async () => {
    const api = fakeApi(notStarted());
    await renderWith(<Plan />, api);
    expect(await screen.findByText("не начат")).toBeTruthy();
    await press(/^Наличные/);
    await fireEvent.changeText(await screen.findByLabelText("Наличных сейчас"), "0");
    await press("Начать учёт");
    await waitFor(() => expect(api.startCash).toHaveBeenCalledWith({ amount: 0 }));
  });

  describe("a start the server refuses because the wallet is already started (ЯВ13)", () => {
    const SAVE_FAILED = "Не удалось сохранить. Попробуйте ещё раз.";
    /** The form thinks the wallet is not started; the server knows it is, and says so from then on. */
    const startedElsewhere = () => {
      const api = fakeApi(notStarted());
      api.startCash.mockImplementation(async () => {
        api.cash.mockResolvedValue({ started: true, start: "2026-11-01", balance: 100_000 });
        throw new ApiError(409);
      });
      return api;
    };
    const tryToStart = async () => {
      await fireEvent.changeText(await screen.findByLabelText("Наличных сейчас"), "500");
      await press("Начать учёт");
    };

    it("reads the wallet again and shows it, without the error", async () => {
      const api = startedElsewhere();
      await renderWith(<Plan />, api);
      await press(/^Наличные/);
      await tryToStart();
      expect(await screen.findByText("Наличных записано 1\u00A0000\u00A0₴, учёт с 1 ноя")).toBeTruthy();
      expect(screen.queryByText(SAVE_FAILED)).toBeNull();
      // The start form is gone. Its field and the count's are both «Наличных сейчас» now (the vocabulary), so the
      // form is told by its button.
      expect(screen.queryByRole("button", { name: "Начать учёт" })).toBeNull();
      expect(api.startCash).toHaveBeenCalledTimes(1);
    });

    it("from «+», moves on to the operation's form", async () => {
      const api = startedElsewhere();
      await renderWith(menu, api);
      await openAdd();
      await press("Поступление");
      await tryToStart();
      expect(await screen.findByLabelText("Сумма")).toBeTruthy();
      expect(screen.queryByText(SAVE_FAILED)).toBeNull();
      expect(screen.queryByLabelText("Наличных сейчас")).toBeNull();
      expect(api.startCash).toHaveBeenCalledTimes(1);
    });

    it("another failure keeps the message and the form, and does not read the wallet again", async () => {
      const api = fakeApi({ ...notStarted(), startCash: jest.fn(async () => { throw new ApiError(500); }) });
      await renderWith(<Plan />, api);
      await press(/^Наличные/);
      await screen.findByLabelText("Наличных сейчас");
      const reads = api.cash.mock.calls.length;
      await tryToStart();
      expect(await screen.findByText(SAVE_FAILED)).toBeTruthy();
      expect(screen.getByLabelText("Наличных сейчас")).toBeTruthy();
      expect(api.cash.mock.calls.length).toBe(reads);
    });

    it("when the wallet cannot be read again, says so and the next try reads it", async () => {
      const api = fakeApi(notStarted());
      // The first reading after the refusal fails; the ones after it answer.
      api.startCash.mockImplementationOnce(async () => {
        api.cash.mockRejectedValueOnce(new ApiError(500));
        throw new ApiError(409);
      });
      api.startCash.mockImplementation(async () => {
        api.cash.mockResolvedValue({ started: true, start: "2026-11-01", balance: 100_000 });
        throw new ApiError(409);
      });
      await renderWith(menu, api);
      await openAdd();
      await press("Поступление");
      await tryToStart();
      expect(await screen.findByText(SAVE_FAILED)).toBeTruthy();
      expect(screen.getByLabelText("Наличных сейчас")).toBeTruthy();
      await press("Начать учёт");
      expect(await screen.findByLabelText("Сумма")).toBeTruthy();
      expect(screen.queryByText(SAVE_FAILED)).toBeNull();
    });
  });

  it("shows cash once, as its own row under money, with the wallet's balance", async () => {
    await renderWith(<Plan />, fakeApi({ ...started(), today: jest.fn(async () => todayFixture({ accounts: { own: 1_282_500, credit: 3_000_000, fop: 0, binance: 0, cash: 250_000 } })) }));
    expect(await screen.findByRole("button", { name: "Наличные" })).toBeTruthy();
    expect(await screen.findByText("2\u00A0500\u00A0₴")).toBeTruthy();
    expect(screen.queryByText("в том числе наличные")).toBeNull();
  });
});

describe("the «Наличные» sheet is not closed silently (ЯВ15б)", () => {
  type Wallet = { started: boolean; start: string | null; balance: number };
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, "alert").mockImplementation(noop);
  });
  afterEach(() => alert.mockRestore());
  const answer = (label: string) =>
    act(async () => (alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[]).find((b) => b.text === label)!.onPress?.());
  // Closing slides out for 200 ms before it calls onClose: wait past it before saying it did not close.
  const outlast = () => act(async () => new Promise<void>((r) => setTimeout(r, 300)));
  /** The server's answer, held until the test gives it: a mock that answers at once never shows the saving. */
  const held = () => {
    let give!: (w: Wallet) => void;
    const promise = new Promise<Wallet>((resolve) => {
      give = resolve;
    });
    return { promise, give };
  };
  const close = () => fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
  const open = async (api: ReturnType<typeof fakeApi>) => {
    const onClose = jest.fn();
    await renderWith(<CashSheet onClose={onClose} />, api);
    await screen.findByLabelText("Наличных сейчас");
    return onClose;
  };

  for (const [name, wallet, button] of [
    ["the count", started, "Сохранить"],
    ["the start", notStarted, "Начать учёт"],
  ] as const) {
    describe(name, () => {
      it("untouched, closes at once", async () => {
        const onClose = await open(fakeApi(wallet()));
        await close();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(alert).not.toHaveBeenCalled();
      });

      it("with an amount typed, asks first; «Остаться» keeps it, «Закрыть» drops it", async () => {
        const onClose = await open(fakeApi(wallet()));
        await fireEvent.changeText(screen.getByLabelText("Наличных сейчас"), "2000");
        await close();
        expect(alert).toHaveBeenCalledWith("Закрыть без сохранения?", undefined, expect.any(Array));
        await answer("Остаться");
        await outlast();
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByLabelText("Наличных сейчас").props.value).toBe("2000");
        await close();
        expect(alert).toHaveBeenCalledTimes(2);
        await answer("Закрыть");
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      });

      it("while saving, does not close; saved, closes without asking", async () => {
        const api = fakeApi(wallet());
        const saving = held();
        (name === "the count" ? api.countCash : api.startCash).mockReturnValueOnce(saving.promise);
        const onClose = await open(api);
        await fireEvent.changeText(screen.getByLabelText("Наличных сейчас"), "2000");
        await fireEvent.press(screen.getByRole("button", { name: button }));
        await waitFor(() => expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState).toMatchObject({ disabled: true }));
        await close();
        await outlast();
        expect(onClose).not.toHaveBeenCalled();
        api.cash.mockResolvedValue({ started: true, start: "2026-11-01", balance: 200_000 });
        await act(async () => saving.give({ started: true, start: "2026-11-01", balance: 200_000 }));
        expect(await screen.findByText("Наличных записано 2 000 ₴, учёт с 1 ноя")).toBeTruthy();
        await waitFor(() => expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState).toMatchObject({ disabled: false }));
        await close();
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        expect(alert).not.toHaveBeenCalled();
      });
    });
  }
});

describe("an operation entered by hand, in Activity", () => {
  it("opens for change, and saves the new amount", async () => {
    const api = fakeApi({ transactions: jest.fn(async () => ({ items: [manual], nextCursor: null, dayTotals: {} })), ...started() });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Рынок"));
    const amount = await screen.findByLabelText("Сумма");
    expect(amount.props.value).toBe("300");
    await fireEvent.changeText(amount, "450");
    await press("Сохранить");
    await waitFor(() => expect(api.patchCashOperation).toHaveBeenCalledWith(5, { kind: "spend", amount: 45_000, category: "groceries", date: manual.localDate, note: "Рынок" }));
  });

  it("has no «Назад»: it was not opened from «+» (ЯВ14)", async () => {
    await renderWith(<Activity />, fakeApi({ transactions: jest.fn(async () => ({ items: [manual], nextCursor: null, dayTotals: {} })), ...started() }));
    await fireEvent.press(await screen.findByText("Рынок"));
    expect(await screen.findByLabelText("Сумма")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Закрыть" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Назад" })).toBeNull();
  });

  it("deletes after asking", async () => {
    const alert = jest.spyOn(Alert, "alert");
    const api = fakeApi({ transactions: jest.fn(async () => ({ items: [manual], nextCursor: null, dayTotals: {} })), ...started() });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Рынок"));
    await press("Удалить");
    const buttons = alert.mock.calls.at(-1)![2] as { text: string; style?: string; onPress?: () => void }[];
    // The refusal keeps the operation: «Оставить», as in every delete window (the vocabulary, ЯВ18а).
    expect(buttons.find((b) => b.style === "cancel")?.text).toBe("Оставить");
    buttons.find((b) => b.text === "Удалить")!.onPress!();
    await waitFor(() => expect(api.deleteCashOperation).toHaveBeenCalledWith(5));
  });

  it("a bank row still opens the type editor", async () => {
    await renderWith(<Activity />, fakeApi());
    await fireEvent.press(await screen.findByText("Кофейня"));
    expect(await screen.findByText("Ещё: тип операции")).toBeTruthy();
    expect(screen.getByText("Категория")).toBeTruthy();
  });

  const KIND_CHIPS = ["Трата", "Поступление", "На свой счёт", "Обмен USDC"];
  // A count surplus as the server wrote it before ЯВ19: an old row keeps its name, and the app tells it by its type.
  const surplus = txFixture({
    id: 11, manual: true, accountKind: "cash", type: "own_transfer", category: "own", description: "Сверка: больше, чем записано",
    amount: 2_950_000, amountUah: 2_950_000, localDate: kyivDate(), exchange: null,
  });

  it("a correction of the balance opens without kinds and saves no kind, so it stays a plus", async () => {
    const api = fakeApi({ transactions: jest.fn(async () => ({ items: [surplus], nextCursor: null, dayTotals: {} })), ...started() });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Сверка: больше, чем записано"));
    const amount = await screen.findByLabelText("Сумма");
    expect(amount.props.value).toBe("29500");
    for (const label of KIND_CHIPS) expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(screen.queryByText(/Наличных меньше/)).toBeNull();
    expect(screen.getByText("Поправка записанных наличных.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Удалить" })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Заметка"), "Нашёл в куртке");
    await press("Сохранить");
    await waitFor(() => expect(api.patchCashOperation).toHaveBeenCalledWith(11, { amount: 2_950_000, date: surplus.localDate, note: "Нашёл в куртке" }));
  });

  // A count that found less writes «Пересчёт наличных» (ЯВ19; «Не записано» before): a purchase on the server, but out
  // of the day's limit (ЯВ1).
  const shortfall = txFixture({
    id: 13, manual: true, accountKind: "cash", type: "spend", category: "uncategorized", description: "Пересчёт наличных",
    amount: -50_000, amountUah: -50_000, localDate: kyivDate(), inLimit: false,
  });
  const openShortfall = async (tx = shortfall) => {
    const alert = jest.spyOn(Alert, "alert");
    await renderWith(<Activity />, fakeApi({ transactions: jest.fn(async () => ({ items: [tx], nextCursor: null, dayTotals: {} })), ...started() }));
    await fireEvent.press(await screen.findByText(tx.description));
    await screen.findByLabelText("Сумма");
    return alert;
  };
  const deleteText = async (alert: jest.SpyInstance) => {
    await press("Удалить");
    return alert.mock.calls.at(-1)![1];
  };

  it("«Пересчёт наличных» says it corrects the balance and leaves the day's limit alone (ЯВ1)", async () => {
    const alert = await openShortfall();
    expect(screen.getByText("Поправка наличных после пересчёта, не тратит лимит.")).toBeTruthy();
    expect(screen.queryByText("Тратит лимит дня.")).toBeNull();
    expect(await deleteText(alert)).toBe("Записанные наличные пересчитаются.");
  });

  it("a cash purchase in the limit still spends it", async () => {
    const alert = await openShortfall({ ...shortfall, inLimit: true });
    expect(screen.getByText("Тратит лимит дня.")).toBeTruthy();
    expect(await deleteText(alert)).toBe("Записанные наличные и лимит пересчитаются.");
  });

  it("an older server, which sends no `inLimit`, keeps the old words", async () => {
    const old: Partial<typeof shortfall> = { ...shortfall };
    delete old.inLimit;
    const alert = await openShortfall(old as typeof shortfall);
    expect(screen.getByText("Тратит лимит дня.")).toBeTruthy();
    expect(await deleteText(alert)).toBe("Записанные наличные и лимит пересчитаются.");
  });

  it("«На свой счёт» still opens with its kinds", async () => {
    const own = txFixture({ id: 12, manual: true, accountKind: "cash", type: "own_transfer", category: "own", description: "Купил USDC", amount: -50_000, amountUah: -50_000, localDate: kyivDate(), exchange: null });
    const api = fakeApi({ transactions: jest.fn(async () => ({ items: [own], nextCursor: null, dayTotals: {} })), ...started() });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Купил USDC"));
    expect((await screen.findByRole("button", { name: "На свой счёт" })).props.accessibilityState.selected).toBe(true);
    for (const label of KIND_CHIPS) expect(screen.getByRole("button", { name: label })).toBeTruthy();
    // Four kinds do not fit the native switch: they stay chips.
    expect(screen.queryByTestId("cash-kind")).toBeNull();
    await press("Сохранить");
    await waitFor(() => expect(api.patchCashOperation).toHaveBeenCalledWith(12, { kind: "own_out", amount: 50_000, date: own.localDate, note: "Купил USDC" }));
  });

  it("shows a failed save calmly", async () => {
    const api = fakeApi({
      transactions: jest.fn(async () => ({ items: [manual], nextCursor: null, dayTotals: {} })),
      patchCashOperation: jest.fn(async () => { throw new ApiError(500); }),
      ...started(),
    });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Рынок"));
    await press("Сохранить");
    expect(await screen.findByText("Не удалось сохранить. Попробуйте ещё раз.")).toBeTruthy();
  });
});

describe("a payment that is waiting, from the phrase of the day", () => {
  const overdue = () => todayFixture({ date: "2026-11-09", upcoming: [{ id: "3", name: "Квартплата", amount: 1_700_000, dueOn: "2026-11-06", kind: "obligation", currency: "UAH" }] });
  const wallet = (balance: number, isStarted = true) => ({ cash: jest.fn(async () => ({ started: isStarted, start: isStarted ? "2026-11-01" : null, balance })) });

  it("names an overdue payment calmly, without the word and without red", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => overdue()) }));
    expect(await screen.findByText("Квартплата ждёт с 6 ноя. Отметьте, если уже оплачено.")).toBeTruthy();
    expect(screen.queryByText("просрочен")).toBeNull();
  });

  it("is marked paid in one tap, without cash when the wallet is not started", async () => {
    const api = fakeApi({ today: jest.fn(async () => overdue()), ...wallet(0, false) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await press(/^Квартплата/);
    expect(screen.queryByLabelText("Из моих наличных")).toBeNull();
    await press("Оплачено");
    await waitFor(() => expect(api.markPaid).toHaveBeenCalledWith(3));
    expect(api.payFromWallet).not.toHaveBeenCalled();
  });

  it("has no «Назад»: it was not opened from «+» (ЯВ14)", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => overdue()) }));
    await press(/^Квартплата/);
    expect(await screen.findByRole("button", { name: "Оплачено" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Назад" })).toBeNull();
  });

  it("is paid from the wallet when it covers the payment", async () => {
    const api = fakeApi({ today: jest.fn(async () => overdue()), ...wallet(2_000_000) });
    await renderWith(<Today onOpenActivity={noop} />, api);
    await press(/^Квартплата/);
    await fireEvent(await screen.findByLabelText("Из моих наличных"), "valueChange", true);
    expect(screen.getByText("Наличные уменьшатся на 17\u00A0000\u00A0₴, лимит не изменится.")).toBeTruthy();
    await press("Оплачено");
    await waitFor(() => expect(api.payFromWallet).toHaveBeenCalledWith(3));
    expect(api.markPaid).not.toHaveBeenCalled();
  });

  it("cannot be paid from a wallet that has less", async () => {
    await renderWith(<Today onOpenActivity={noop} />, fakeApi({ today: jest.fn(async () => overdue()), ...wallet(1_000_000) }));
    await press(/^Квартплата/);
    expect((await screen.findByLabelText("Из моих наличных")).props.disabled).toBe(true);
    expect(screen.getByText("Наличных записано 10\u00A0000\u00A0₴. Если их было больше — просто отметьте оплату.")).toBeTruthy();
  });
});

describe("a planned payment paid from the wallet, in Activity", () => {
  it("can only be deleted, which opens the payment again", async () => {
    const paid = txFixture({ id: 9, manual: true, accountKind: "cash", type: "obligation", description: "Квартплата", amount: -1_700_000, amountUah: -1_700_000, category: "transfer" });
    const api = fakeApi({ transactions: jest.fn(async () => ({ items: [paid], nextCursor: null, dayTotals: {} })), ...started() });
    await renderWith(<Activity />, api);
    await fireEvent.press(await screen.findByText("Квартплата"));
    expect(await screen.findByText("Платёж из плана, оплачен наличными. Если удалить, платёж снова станет неоплаченным.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Сохранить" })).toBeNull();
    expect(screen.getByRole("button", { name: "Удалить" })).toBeTruthy();
  });
});

describe("a cash purchase's categories (В5)", () => {
  it("are the server's, own ones included, without «Возвраты»", async () => {
    const categories = jest.fn(async () => [
      { key: "groceries", name: "Еда", icon: "cart" as const, system: false },
      { key: "c_cat", name: "Кот", icon: "paw" as const, system: false },
      { key: "refund", name: "Возвраты", icon: "arrowIn" as const, system: true },
      { key: "uncategorized", name: "Без категории", icon: "circle" as const, system: true },
    ]);
    const api = fakeApi({ ...started(), categories });
    await renderWith(menu, api);
    await openAdd();
    await press("Трата");
    await fireEvent.changeText(await screen.findByLabelText("Сумма"), "120");
    await press("Кот");
    // The server's icons, own categories included (Я7).
    expect(within(screen.getByRole("button", { name: "Кот" })).getByTestId("icon-paw")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Еда" })).getByTestId("icon-cart")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Возвраты" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Кафе и рестораны" })).toBeNull();
    await press("Сохранить");
    await waitFor(() => expect(api.addCashOperation).toHaveBeenCalledWith({ kind: "spend", amount: 12_000, category: "c_cat", date: kyivDate() }));
  });

  it("an operation of an own category opens with it chosen", async () => {
    const categories = jest.fn(async () => [{ key: "c_cat", name: "Кот", icon: "paw" as const, system: false }]);
    const own = { ...manual, category: "c_cat" };
    await renderWith(<Activity />, fakeApi({ transactions: jest.fn(async () => ({ items: [own], nextCursor: null, dayTotals: {} })), ...started(), categories }));
    await fireEvent.press(await screen.findByText("Рынок"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Кот" }).props.accessibilityState.selected).toBe(true));
  });
});
